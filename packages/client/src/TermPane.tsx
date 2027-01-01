import { useCallback, useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { rulesFor } from "./agents/index.js";
import CodeFrames, { type AgentCode } from "./CodeFrames.js";
import { parseBlocks } from "./codeBlocks.js";
import { useKisterminal } from "./context.js";
import { createTerm, fontSizeFor } from "./createTerm.js";
import { copyText, IS_MAC, isTouch, readClipboard } from "./device.js";
import DownloadDialog from "./DownloadDialog.js";

export interface TermSession {
  id: string;
  title: string;
  createdAt: number;
  cols: number;
  rows: number;
  clients: number;
  cwd: string;
  attached: boolean;
  windows: number;
}

type Status = "connecting" | "open" | "closed" | "ended" | "detached";

/** Buttons in the bar → file picker or download dialog of the active session. */
export const UPLOAD_EVENT = "kisterminal-upload";
export const DOWNLOAD_EVENT = "kisterminal-download";

/** Input older than this is not sent any more after a reconnect: nobody expects it then. */
const HOLD_MS = 15_000;

const dimmed = (text: string) => `\r\n\x1b[38;5;244m── ${text} ──\x1b[0m\r\n`;

/**
 * One shell. It stays mounted as long as the session exists; switching tabs only
 * hides it, so scrollback and focus survive. The PTY lives on the server anyway,
 * even with the browser closed.
 */
export default function TermPane({ session, visible, onEnded }: {
  session: TermSession;
  visible: boolean;
  onEnded: (id: string) => void;
}) {
  const kt = useKisterminal();
  const { t, exchangeDir } = kt;
  // The terminal is built once, a change of language must not tear it down
  const ktRef = useRef(kt);
  ktRef.current = kt;
  const hostRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const retryRef = useRef(0);
  const endedRef = useRef(false);
  const everOpenRef = useRef(false);
  /** What was typed while nobody knows whether the connection is still alive. null = it is. */
  const heldRef = useRef<{ since: number; input: unknown[] } | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const ctrlRef = useRef(false);
  const pastingRef = useRef(false);
  /**
   * True while the stored history is replayed into xterm after (re)attaching.
   * The history still holds terminal queries (DA1/DA2 from tmux); xterm would
   * answer them again and the answers ("1;2c0;276;0c") would land in the shell
   * as typed input. bash swallows them, zsh shows them.
   */
  const replayingRef = useRef(false);
  const [ctrl, setCtrl] = useState(false);
  const [status, setStatus] = useState<Status>("connecting");
  /** For browsers without the clipboard API (everything but localhost and https). */
  const [pasteOpen, setPasteOpen] = useState(false);
  const pasteBoxRef = useRef<HTMLTextAreaElement>(null);

  const send = useCallback((msg: { t: string; d?: string; cols?: number; rows?: number }) => {
    const ws = wsRef.current;
    const held = heldRef.current;
    if (held && msg.t === "in") {
      held.input.push(msg);
      return;
    }
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  /**
   * Focus back to the terminal, but only if it was there. iOS takes a focus() in
   * a tap handler as a gesture and opens the keyboard, which nobody wants who
   * just taps a key in the bar.
   */
  const refocus = useCallback(() => {
    const a = document.activeElement;
    if (a && hostRef.current?.contains(a)) termRef.current?.focus();
  }, []);

  const tap = (d: string) => {
    send({ t: "in", d });
    refocus();
  };

  /** Short feedback above the terminal, so that copying never fails silently. */
  const hintTimer = useRef(0);
  const [hint, setHint] = useState("");
  const flash = useCallback((text: string) => {
    setHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(""), 2200);
  }, []);
  useEffect(() => () => window.clearTimeout(hintTimer.current), []);

  /** false = please leave it to the browser. */
  const copySelection = useCallback((): boolean => {
    const term = termRef.current;
    if (!term) return false;
    const { t } = ktRef.current;
    if (!term.hasSelection()) {
      flash(t.nothingSelected(IS_MAC));
      return true;
    }
    if (!copyText(term.getSelection())) return false;
    flash(t.copiedHint);
    term.focus();
    return true;
  }, [flash]);

  /** Code blocks from the answers of the agent, for frame and copy button. */
  const [agentCode, setAgentCode] = useState<AgentCode | null>(null);
  const copyBlock = useCallback(
    (code: string): boolean => {
      // Copying takes the focus for a moment. Give it back only if the terminal
      // had it, otherwise the keyboard opens on iOS.
      const had = !!hostRef.current?.contains(document.activeElement);
      const ok = copyText(code);
      if (had) termRef.current?.focus();
      if (!ok) flash(ktRef.current.t.copyFailed);
      return ok;
    },
    [flash]
  );

  /**
   * `term.paste()` and not raw input: it uses bracketed paste if the application
   * asked for it. Without, the shell runs every line of a multi-line text at once.
   */
  const pasteInto = useCallback((text: string) => {
    if (!text) return;
    pastingRef.current = true; // the sticky Ctrl must not touch pasted text
    termRef.current?.paste(text);
    pastingRef.current = false;
    termRef.current?.focus();
  }, []);

  const doPaste = useCallback(async () => {
    const text = await readClipboard();
    if (text === null) setPasteOpen(true);
    else pasteInto(text);
  }, [pasteInto]);

  const closePaste = () => {
    setPasteOpen(false);
    termRef.current?.focus();
  };

  const confirmPaste = () => {
    const text = pasteBoxRef.current?.value ?? "";
    setPasteOpen(false);
    pasteInto(text);
  };

  /**
   * Uploads files and writes their paths into the input without sending it, the
   * question for Claude follows. Claude Code attaches pasted image paths itself.
   */
  const fileRef = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const uploadFiles = async (files: File[]) => {
    const paths: string[] = [];
    for (const [i, f] of files.entries()) {
      const label = files.length > 1 ? `${i + 1}/${files.length} ` : "";
      try {
        paths.push(await kt.upload(f, (pct) => flash(t.uploading(label, pct))));
      } catch (e) {
        flash(`${f.name}: ${(e as Error).message}`);
        break;
      }
    }
    if (!paths.length) return;
    if (paths.length === files.length) flash(t.uploaded(paths.length, exchangeDir));
    pasteInto(paths.join(" ") + " ");
  };

  const [downloadOpen, setDownloadOpen] = useState(false);
  const closeDownload = () => {
    setDownloadOpen(false);
    refocus();
  };

  useEffect(() => {
    const forMe = (fn: () => void) => (e: Event) => {
      if ((e as CustomEvent<string>).detail === session.id) fn();
    };
    const onUpload = forMe(() => fileRef.current?.click());
    const onDownload = forMe(() => setDownloadOpen(true));
    window.addEventListener(UPLOAD_EVENT, onUpload);
    window.addEventListener(DOWNLOAD_EVENT, onDownload);
    return () => {
      window.removeEventListener(UPLOAD_EVENT, onUpload);
      window.removeEventListener(DOWNLOAD_EVENT, onDownload);
    };
  }, [session.id]);

  // --- Build the terminal once ---
  useEffect(() => {
    const { term, fit, dispose } = createTerm(hostRef.current!, {
      input: (d) => send({ t: "in", d }),
      typed: (d) => {
        if (replayingRef.current) return;
        // The Ctrl key of the bar is sticky: it turns the next letter from the
        // on-screen keyboard into a control character
        if (ctrlRef.current && d.length === 1 && !pastingRef.current) {
          ctrlRef.current = false;
          setCtrl(false);
          const code = d.toUpperCase().charCodeAt(0);
          if (code >= 64 && code <= 95) d = String.fromCharCode(code - 64);
        }
        send({ t: "in", d });
      },
      copy: copySelection,
      paste: () => void doPaste(),
      openPasteDialog: () => setPasteOpen(true),
      debug: (d) => send({ t: "dbg", d }),
    });
    termRef.current = term;
    fitRef.current = fit;
    return () => {
      dispose();
      termRef.current = null;
    };
  }, [send, doPaste, copySelection]);

  // --- WebSocket with automatic reconnect ---
  //
  // A phone that sleeps, or changes from Wi-Fi to mobile, loses the connection
  // without the page being told: the socket still says OPEN and swallows all
  // input. So ask the server when the page wakes up, and when it was silent.
  useEffect(() => {
    let closedByUs = false;
    /** The next try, or the end of the patience with the current one. */
    let timer: number | undefined;
    const reconnectIn = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(connect, ms);
    };
    let started = 0;
    let heard = 0;

    /** The server has answered: send what was held back, unless it is too old to be expected. */
    const alive = (ws: WebSocket) => {
      window.clearTimeout(timer);
      const held = heldRef.current;
      heldRef.current = null;
      if (held && Date.now() - held.since < HOLD_MS) held.input.forEach((m) => ws.send(JSON.stringify(m)));
    };

    const check = (woke: boolean) => {
      if (closedByUs || endedRef.current) return;
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        if (heldRef.current) return; // is being checked already
        heldRef.current = { since: Date.now(), input: [] };
        ws.send(JSON.stringify({ t: "ping" }));
        reconnectIn(woke ? 2500 : 8000);
      } else if (woke && Date.now() - started > 1000) {
        connect(); // no patience left over from before the sleep
      }
    };

    const connect = () => {
      if (closedByUs || endedRef.current) return;
      started = Date.now();
      reconnectIn(10_000);
      setStatus("connecting");
      const term0 = termRef.current;
      const size = term0 ? `&cols=${term0.cols}&rows=${term0.rows}` : "";
      const url = new URL(ktRef.current.url(`/ws?id=${encodeURIComponent(session.id)}${size}`), location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(url.href);
      const old = wsRef.current;
      wsRef.current = ws;
      old?.close(); // a dead one reports its end much later, by then it must not count any more

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        reconnectIn(30_000); // until the history is here
        retryRef.current = 0;
        everOpenRef.current = true;
        setStatus("open");
      };
      ws.onmessage = (ev) => {
        if (wsRef.current !== ws) return;
        const msg = JSON.parse(ev.data as string);
        heard = Date.now();
        if (msg.t === "attach" || msg.t === "pong") alive(ws);
        else if (heldRef.current) reconnectIn(2500); // much output, the answer is still behind it
        const term = termRef.current;
        if (!term) return;
        const over = (status: Status, line: string) => {
          endedRef.current = true;
          closedByUs = true;
          setStatus(status);
          term.write(dimmed(line));
          onEnded(session.id);
        };
        if (msg.t === "attach") {
          term.reset();
          if (msg.history) {
            replayingRef.current = true;
            term.write(msg.history, () => {
              replayingRef.current = false;
            });
          }
          // Only the visible tab may set the size, a hidden one has none
          if (visibleRef.current) {
            fitRef.current?.fit();
            send({ t: "resize", cols: term.cols, rows: term.rows });
          }
        } else if (msg.t === "out") {
          term.write(msg.d);
        } else if (msg.t === "code") {
          const rules = rulesFor(msg.agent);
          const fresh = (msg.texts as { id: string; text: string }[]).flatMap((x) => parseBlocks(x.id, x.text));
          if (msg.reset || !rules) setAgentCode(rules && { rules, blocks: fresh });
          else if (fresh.length) setAgentCode((old) => ({ rules, blocks: [...(old?.blocks ?? []), ...fresh].slice(-1000) }));
        } else if (msg.t === "detached") {
          over("detached", ktRef.current.t.detachedLine);
        } else if (msg.t === "exit") {
          over("ended", ktRef.current.t.endedLine(msg.code));
        }
      };
      ws.onclose = () => {
        if (wsRef.current !== ws || closedByUs || endedRef.current) return;
        retryRef.current += 1;
        // Never got through: the session no longer exists
        if (!everOpenRef.current && retryRef.current >= 3) {
          endedRef.current = true;
          setStatus("ended");
          onEnded(session.id);
          return;
        }
        setStatus("closed");
        reconnectIn(Math.min(1000 * retryRef.current, 5000));
      };
      ws.onerror = () => ws.close();
    };

    connect();

    const wake = () => {
      if (!document.hidden) check(true);
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", wake);
    // iOS does not always fire these. But timers stand still in the sleep, so a gap tells it, too
    let ticked = Date.now();
    const ticker = window.setInterval(() => {
      if (document.hidden) return;
      const now = Date.now();
      const slept = now - ticked > 6000;
      ticked = now;
      if (slept || now - heard > 20_000) check(slept);
    }, 2000);
    return () => {
      closedByUs = true;
      window.clearTimeout(timer);
      window.clearInterval(ticker);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", wake);
      heldRef.current = null;
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [session.id, send, onEnded]);

  // --- Size: when the window changes and when the tab is shown ---
  useEffect(() => {
    const resize = () => {
      const term = termRef.current;
      if (!visible || !term) return;
      const size = fontSizeFor();
      if (term.options.fontSize !== size) term.options.fontSize = size;
      fitRef.current?.fit();
      send({ t: "resize", cols: term.cols, rows: term.rows });
    };
    let raf = 0;
    let shown = 0;
    if (visible) {
      raf = requestAnimationFrame(resize); // has a size only in the next frame
      shown = window.setTimeout(resize, 80);
      termRef.current?.focus();
    }
    window.addEventListener("resize", resize);
    // The on-screen keyboard only changes the visual viewport
    window.visualViewport?.addEventListener("resize", resize);
    // At once and then when things have settled: while a sidebar slides, the
    // width changes in every frame, and tmux would redraw for each of them.
    let settle = 0;
    const ro = new ResizeObserver(() => {
      if (!settle) resize();
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        settle = 0;
        resize();
      }, 90);
    });
    if (hostRef.current) ro.observe(hostRef.current);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(shown);
      window.clearTimeout(settle);
      window.removeEventListener("resize", resize);
      window.visualViewport?.removeEventListener("resize", resize);
      ro.disconnect();
    };
  }, [visible, send]);

  const key = (label: string, onClick: () => void, on = false) => (
    <button className={"kt-key" + (on ? " kt-on" : "")} onClick={onClick}>{label}</button>
  );

  return (
    <div
      className="kt-pane"
      style={{ display: visible ? "flex" : "none" }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDropping(false);
        void uploadFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = ""; // otherwise the same file cannot be picked twice in a row
          void uploadFiles(files);
        }}
      />
      {dropping && <div className="kt-drop">{t.drop(exchangeDir)}</div>}
      {status !== "open" && (
        <div className={"kt-status" + (status === "ended" ? " kt-ended" : "")}>
          {{ connecting: t.connecting, closed: t.retrying, ended: t.ended, detached: t.detached }[status]}
        </div>
      )}
      {hint && <div className="kt-hint">{hint}</div>}
      {/* The inner box has no padding: the fit addon would count it as space for
          text. Its children belong to xterm.js, so everything else stays outside. */}
      <div className="kt-host" ref={boxRef}>
        <div className="kt-inner" ref={hostRef} />
        <CodeFrames termRef={termRef} boxRef={boxRef} code={agentCode} visible={visible} onCopy={copyBlock} />
      </div>
      {isTouch() && (
        /* Without preventDefault the terminal loses focus and the keyboard closes with every tap */
        <div className="kt-keys" onMouseDown={(e) => e.preventDefault()}>
          {key("⏎", () => tap("\r"))}
          {key("esc", () => tap("\x1b"))}
          {key("tab", () => tap("\t"))}
          {key("⇧tab", () => tap("\x1b[Z"))}
          {key(t.keys.ctrl, () => {
            ctrlRef.current = !ctrlRef.current;
            setCtrl(ctrlRef.current);
            refocus();
          }, ctrl)}
          {key("^C", () => tap("\x03"))}
          {key("↑", () => tap("\x1b[A"))}
          {key("↓", () => tap("\x1b[B"))}
          {key("←", () => tap("\x1b[D"))}
          {key("→", () => tap("\x1b[C"))}
          {/* Claude Code: new line without sending */}
          {key("⏎↓", () => tap("\x1b\r"))}
          {key(t.keys.paste, () => void doPaste())}
          {key(t.keys.file, () => fileRef.current?.click())}
          {key(t.keys.get, () => setDownloadOpen(true))}
          {key(t.keys.copy, () => {
            copySelection();
            refocus();
          })}
        </div>
      )}

      {downloadOpen && <DownloadDialog onClose={closeDownload} />}

      {/* Without the clipboard API the browser still fills any real input field on
          an ordinary Cmd+V. The text is passed on right when it is pasted. */}
      {pasteOpen && (
        <div className="kt-overlay" onClick={closePaste}>
          <div className="kt-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <h3>{t.pasteTitle}</h3>
            <p>{t.pasteText(t.pasteKeys(IS_MAC))}</p>
            <textarea
              ref={pasteBoxRef}
              className="kt-input kt-paste-box"
              autoFocus
              spellCheck={false}
              placeholder={`${t.pasteKeys(IS_MAC)} …`}
              onPaste={(e) => {
                const text = e.clipboardData.getData("text/plain");
                if (!text) return;
                e.preventDefault();
                setPasteOpen(false);
                pasteInto(text);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") closePaste();
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  confirmPaste();
                }
              }}
            />
            <div className="kt-actions">
              <button className="kt-btn" onClick={closePaste}>{t.cancel}</button>
              <button className="kt-btn kt-primary" onClick={confirmPaste}>{t.paste}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
