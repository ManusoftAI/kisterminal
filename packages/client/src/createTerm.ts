import { Terminal, type ILink } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { IS_MAC } from "./device.js";
import { openLink, oscLinkAt, urlsAround } from "./links.js";

/** The background is repeated in tmux.conf (mode-style) and style.css (.kt-host). */
const THEME = {
  background: "#101010", foreground: "#d6d6d0", cursor: "#3987e5", cursorAccent: "#101010",
  selectionBackground: "rgba(57,135,229,0.35)",
  black: "#101010", red: "#d03b3b", green: "#0ca30c", yellow: "#fab219",
  blue: "#3987e5", magenta: "#b06de0", cyan: "#3aa8a8", white: "#d6d6d0",
  brightBlack: "#898781", brightRed: "#ec6a6a", brightGreen: "#4cc94c", brightYellow: "#ffd166",
  brightBlue: "#6fa8ee", brightMagenta: "#cf9bf0", brightCyan: "#63c9c9", brightWhite: "#ffffff",
};

/** With a larger font a phone shows fewer than 40 columns. */
export const fontSizeFor = () => (window.innerWidth < 500 ? 10 : window.innerWidth < 900 ? 12 : 13);

export interface TermHooks {
  /** Bytes for the shell. */
  input: (d: string) => void;
  /** What the user typed or pasted; may still be changed (sticky Ctrl). */
  typed: (d: string) => void;
  /** Copies the selection. false = leave it to the browser. */
  copy: () => boolean;
  /** Pastes from the clipboard. */
  paste: () => void;
  openPasteDialog: () => void;
  debug: (d: string) => void;
}

/** xterm.js with everything keyboard, mouse and touch need. */
export function createTerm(host: HTMLElement, hooks: TermHooks): { term: Terminal; fit: FitAddon; dispose: () => void } {
  /** When a tap last opened a link: the synthetic click after it must not open another tab. */
  let lastTapOpen = 0;
  const justTapped = () => Date.now() - lastTapOpen < 1000;

  const term = new Terminal({
    allowProposedApi: true,
    fontFamily: 'ui-monospace, "Cascadia Code", "JetBrains Mono", Menlo, Consolas, monospace',
    fontSize: fontSizeFor(),
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 20000,
    macOptionIsMeta: true,
    // While an application has the mouse (Claude Code, vim, less), dragging
    // belongs to it and selecting needs a modifier. xterm.js uses Shift, on the
    // Mac Option, and that only with this switch. Without it there is no way to
    // select anything in Claude Code on a Mac.
    macOptionClickForcesSelection: true,
    theme: THEME,
    // OSC 8 links: without a handler xterm.js asks with confirm(), which blocks the page
    linkHandler: {
      activate: (_e, uri) => {
        if (!justTapped()) openLink(uri);
      },
    },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";

  // tmux 3.8 asks which modes the terminal knows. xterm.js could answer, but esbuild (Vite) breaks that function
  // when it minifies 6.0.0: "i is not defined", and nothing is drawn any more. Only this mode matters to tmux.
  for (const prefix of ["?", undefined]) {
    term.parser.registerCsiHandler({ prefix, intermediates: "$", final: "p" }, ([mode]) => {
      const state = prefix && mode === 2026 ? (term.modes.synchronizedOutputMode ? 1 : 2) : 0; // 0 = unknown
      hooks.typed(`\x1b[${prefix ?? ""}${mode};${state}$y`);
      return true;
    });
  }

  term.open(host);
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch {
    /* no WebGL, the DOM renderer is good enough */
  }

  // Plain text addresses: underlined on hover, a click opens a new tab
  term.registerLinkProvider({
    provideLinks(y, callback) {
      const row = y - 1;
      const links: ILink[] = urlsAround(term, row)
        .filter((u) => u.start.y <= row && u.end.y >= row)
        .map((u) => ({
          text: u.url,
          range: { start: { x: u.start.x + 1, y: u.start.y + 1 }, end: { x: u.end.x + 1, y: u.end.y + 1 } },
          decorations: { pointerCursor: true, underline: true },
          activate: (e, text) => {
            if (e.button === 0 && !justTapped()) openLink(text);
          },
        }));
      callback(links.length ? links : undefined);
    },
  });

  const screenEl = () => term.element?.querySelector<HTMLElement>(".xterm-screen") ?? null;
  /** Height of a row in CSS pixels, to turn wheel and swipe distances into lines. */
  const rowHeight = () => {
    const screen = screenEl();
    return screen && term.rows ? screen.clientHeight / term.rows : 17;
  };

  // ---------- Scrolling ----------
  //
  // Who gets it depends on who owns the screen. Full-screen applications with
  // mouse tracking (Claude Code, vim, less) have a scrollback of their own and
  // get wheel events. Otherwise tmux scrolls its history. xterm.js' own buffer
  // is always the wrong one: tmux draws on the alternate screen, it stays empty.

  const appOwnsMouse = () => term.modes.mouseTrackingMode !== "none";

  /** Alt+PageUp/PageDown is bound to copy mode in tmux.conf, three lines per key press. */
  const scrollTmux = (lines: number) => {
    const key = lines < 0 ? "\x1b[5;3~" : "\x1b[6;3~";
    hooks.input(key.repeat(Math.min(Math.ceil(Math.abs(lines) / 3), 12)));
  };

  // `modes` tells whether the application wants the mouse but not in which
  // encoding, so watch for DECSET 1006 (SGR). Returning false lets xterm.js
  // process the sequence as usual.
  let sgrMouse = false;
  term.parser.registerCsiHandler({ prefix: "?", final: "h" }, (params) => {
    if (params.includes(1006)) sgrMouse = true;
    return false;
  });
  term.parser.registerCsiHandler({ prefix: "?", final: "l" }, (params) => {
    if (params.includes(1006)) sgrMouse = false;
    return false;
  });

  /** One wheel click for the application, in the encoding it asked for. */
  const sendWheel = (up: boolean, x: number, y: number) => {
    const btn = up ? 64 : 65;
    const col = Math.min(Math.max(1, x), term.cols);
    const row = Math.min(Math.max(1, y), term.rows);
    hooks.input(
      sgrMouse
        ? `\x1b[<${btn};${col};${row}M`
        : `\x1b[M${String.fromCharCode(32 + btn, 32 + col, 32 + row)}`
    );
  };

  /**
   * Has to be xterm.js' own hook and not a DOM listener: its listener sits
   * further inside, comes first, and on the alternate screen turns every wheel
   * step into cursor up/down, which would page through the shell's history.
   */
  let wheelRest = 0;
  term.attachCustomWheelEventHandler((e) => {
    if (appOwnsMouse()) return true;
    const h = rowHeight();
    // deltaMode: 0 = pixels, 1 = lines, 2 = pages
    wheelRest += e.deltaMode === 1 ? e.deltaY * h : e.deltaMode === 2 ? e.deltaY * term.rows * h : e.deltaY;
    const lines = Math.trunc(wheelRest / h);
    if (lines) {
      wheelRest -= lines * h;
      scrollTmux(lines);
    }
    return false;
  });

  // ---------- Keyboard ----------

  /**
   * Pasting is left to the browser: it fires a paste event at the hidden textarea,
   * also over http, where the page itself may not read the clipboard. Some
   * browsers do not, so check shortly after and do it ourselves.
   */
  let pasteSeen = false;
  const markPaste = () => {
    pasteSeen = true;
  };
  const pasteWatchdog = (otherwise: () => void) => {
    pasteSeen = false;
    window.setTimeout(() => {
      if (!pasteSeen) otherwise();
    }, 300);
  };

  /**
   * Everything goes to the shell. xterm.js calls preventDefault() for all keys it
   * translates, so Ctrl+R, Ctrl+S, Tab, Esc and F1–F12 do not reach the browser.
   * Here are only the exceptions.
   */
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    const handled = () => {
      e.preventDefault();
      return false;
    };
    const key = e.key.toLowerCase();
    // Ctrl+Shift+C/V everywhere, on the Mac Cmd+C/V too. The shell needs Ctrl+C/V itself.
    const copyKeys = (e.ctrlKey && e.shiftKey && !e.altKey) || (IS_MAC && e.metaKey && !e.ctrlKey && !e.altKey);
    if (copyKeys && key === "c") {
      // If copying fails, let the event pass: the browser then fires its own copy event
      return hooks.copy() ? handled() : true;
    }
    if (copyKeys && key === "v") {
      if (IS_MAC && e.metaKey && !e.shiftKey) {
        pasteWatchdog(hooks.openPasteDialog);
        return true;
      }
      pasteWatchdog(hooks.paste);
      return false; // not for the shell, and not handled either
    }
    // macOptionIsMeta turns Option+key into ESC+key. On German and Swiss Mac
    // keyboards @ # | [ ] { } \ ~ are typed with Option, though (Option+G = @).
    // A printable ASCII character is therefore text. Anything else (Option+B = ∫)
    // stays Meta, so that jumping by words keeps working.
    if (IS_MAC && e.altKey && !e.ctrlKey && !e.metaKey && /^[ -~]$/.test(e.key) && !/^[a-z0-9]$/i.test(e.key)) {
      hooks.input(e.key);
      return handled();
    }
    // Claude Code: ESC+CR is "new line without sending" (like Option+Enter)
    if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      hooks.input("\x1b\r");
      return handled();
    }
    // Shift+PageUp/PageDown scrolls as in any terminal
    if (e.shiftKey && !e.ctrlKey && !e.altKey && (e.key === "PageUp" || e.key === "PageDown")) {
      if (!appOwnsMouse()) scrollTmux((e.key === "PageUp" ? -1 : 1) * Math.max(1, term.rows - 2));
      return handled();
    }
    return true;
  });
  term.onData(hooks.typed);
  term.onBinary(hooks.input);

  /**
   * iPhone Mirroring (Mac → Safari on the iPhone) delivers characters only as
   * `input` events, without a keydown for the character. If Shift or Option is
   * held (/ = Shift+7), xterm.js has seen the keydown of the modifier and drops
   * the input (`_inputEvent`: composed && _keyDownSeen), so feed it in here.
   * Ordinary keyboards never get to this point, for them xterm.js has already
   * handled the keydown of the character.
   */
  const MODS = new Set(["Shift", "Alt", "AltGraph", "CapsLock"]);
  let onlyModsDown = false;
  let realBackspace = false;
  const onKeyTrack = (e: KeyboardEvent) => {
    if (e.type === "keydown") {
      onlyModsDown = MODS.has(e.key);
      realBackspace = e.key === "Backspace";
    } else {
      onlyModsDown = false;
      if (e.key === "Backspace") realBackspace = false;
    }
  };
  const onMirrorInput = (e: Event) => {
    const ev = e as InputEvent;
    if (ev.type === "input" && ev.inputType === "insertText" && ev.data && onlyModsDown) {
      e.stopImmediatePropagation();
      term.input(ev.data, true);
      return;
    }
    // Backspace without a keydown: Safari would only delete in the text field
    if (ev.type === "beforeinput" && !realBackspace &&
        (ev.inputType === "deleteContentBackward" || ev.inputType === "deleteWordBackward")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      term.input(ev.inputType === "deleteWordBackward" ? "\x17" : "\x7f", true);
    }
  };

  /** `?keydebug` in the address sends every key event to the server's log (option keyDebug). */
  const keyDebug = new URLSearchParams(location.search).has("keydebug");
  const onDebug = (e: Event) => {
    const k = e as KeyboardEvent & InputEvent;
    hooks.debug(
      JSON.stringify({
        type: e.type,
        key: k.key, code: k.code, keyCode: k.keyCode, which: k.which,
        mods: [k.shiftKey && "S", k.ctrlKey && "C", k.altKey && "A", k.metaKey && "M"].filter(Boolean).join(""),
        comp: k.isComposing, inputType: k.inputType, data: k.data,
        prevented: e.defaultPrevented,
        ta: (e.target as HTMLTextAreaElement)?.value?.slice(-10),
      })
    );
  };
  if (keyDebug) term.onData((d) => hooks.debug("onData " + JSON.stringify(d)));

  // ---------- Mouse and touch ----------

  /** Middle click pastes, as usual on X11. */
  const onAux = (e: MouseEvent) => {
    if (e.button !== 1) return;
    e.preventDefault();
    hooks.paste();
  };

  /**
   * Swipes scroll. Left to Safari they become pull-to-refresh, hence
   * `touch-action: none` in the CSS and the translation here. A tap without
   * movement stays untouched, so that focus and selection keep working.
   */
  let lastY: number | null = null;
  let rest = 0;
  let cell = { col: 1, row: 1 };
  let tap: { x: number; y: number; t: number; moved: boolean } | null = null;
  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) {
      lastY = null;
      tap = null;
      return;
    }
    const t0 = e.touches[0];
    lastY = t0.clientY;
    rest = 0;
    tap = { x: t0.clientX, y: t0.clientY, t: Date.now(), moved: false };
    // Pointer position for the wheel events: where the finger is
    const box = host.getBoundingClientRect();
    const screen = screenEl();
    const w = screen && term.cols ? screen.clientWidth / term.cols : 8;
    cell = {
      col: Math.round((t0.clientX - box.left) / w) + 1,
      row: Math.round((t0.clientY - box.top) / rowHeight()) + 1,
    };
  };
  const onTouchMove = (e: TouchEvent) => {
    if (lastY === null || e.touches.length !== 1) return;
    const y = e.touches[0].clientY;
    if (tap && Math.hypot(e.touches[0].clientX - tap.x, y - tap.y) > 10) tap.moved = true;
    rest += lastY - y; // swiping up = further down in the buffer
    lastY = y;
    e.preventDefault();
    const h = rowHeight();
    const lines = Math.trunc(rest / h);
    if (!lines) return;
    rest -= lines * h;
    if (appOwnsMouse()) {
      for (let i = 0; i < Math.min(Math.abs(lines), 10); i++) sendWheel(lines < 0, cell.col, cell.row);
    } else {
      scrollTmux(lines);
    }
  };
  /**
   * A tap on an address opens it. xterm.js relies on hovering to find links, and
   * touch knows no hovering, so look up what is below the finger.
   */
  const onTouchEnd = (e: TouchEvent) => {
    lastY = null;
    const t = tap;
    tap = null;
    if (!t || t.moved || Date.now() - t.t > 600 || e.type !== "touchend") return;
    const screen = screenEl();
    if (!screen || !term.cols || !term.rows) return;
    const box = screen.getBoundingClientRect();
    const col = Math.floor(((t.x - box.left) / box.width) * term.cols);
    const row = Math.floor(((t.y - box.top) / box.height) * term.rows);
    if (col < 0 || row < 0 || col >= term.cols || row >= term.rows) return;
    const y = term.buffer.active.viewportY + row;
    const at = (p: { x: number; y: number }) => p.y * term.cols + p.x;
    const pos = at({ x: col, y });
    const url = oscLinkAt(term, col, y) ?? urlsAround(term, y).find((u) => pos >= at(u.start) && pos <= at(u.end))?.url;
    if (!url) return;
    lastTapOpen = Date.now();
    openLink(url);
  };

  const listeners = new AbortController();
  const on = (types: string[], fn: (e: any) => void, opts: AddEventListenerOptions = {}) => {
    for (const type of types) host.addEventListener(type, fn, { ...opts, signal: listeners.signal });
  };
  on(["keydown", "keyup"], onKeyTrack, { capture: true });
  on(["input", "beforeinput"], onMirrorInput, { capture: true });
  if (keyDebug) {
    on(["keydown", "keypress", "keyup", "beforeinput", "input", "compositionstart", "compositionupdate", "compositionend"],
      onDebug, { capture: true });
  }
  on(["auxclick"], onAux);
  on(["paste"], markPaste, { capture: true });
  on(["touchstart"], onTouchStart, { passive: true });
  on(["touchmove"], onTouchMove, { passive: false });
  on(["touchend", "touchcancel"], onTouchEnd, { passive: true });

  return {
    term,
    fit,
    dispose: () => {
      listeners.abort();
      term.dispose();
    },
  };
}
