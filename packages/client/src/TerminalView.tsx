import {
  forwardRef, Fragment, useCallback, useEffect, useImperativeHandle, useRef, useState, type ForwardedRef, type ReactNode,
} from "react";
import {
  Plus, Minus, X, TerminalSquare, RefreshCw, Moon, Unplug,
  Maximize2, Minimize2, Expand, Shrink, ExternalLink, Paperclip, Download,
} from "lucide-react";
import { useKisterminal, KisterminalProvider, type KisterminalOptions } from "./context.js";
import { isTouch } from "./device.js";
import { LauncherIcon, type Launcher } from "./launchers.js";
import TermPane, { DOWNLOAD_EVENT, UPLOAD_EVENT, type TermSession } from "./TermPane.js";

// Keyboard Lock API: keeps Esc with the page in full screen. Secure contexts only.
declare global {
  interface Navigator {
    keyboard?: { lock?(keys?: string[]): Promise<void>; unlock?(): void };
  }
}

/**
 * Another entry in the "New" menu, for things only the page can do. What just
 * opens a shell with a command belongs into the server's option `launchers`.
 */
export interface MenuItem {
  label: string;
  icon?: ReactNode;
  tooltip?: string;
  onSelect: () => void;
}

/** A tab that is no shell, e.g. a remote desktop. The page owns it, this view only shows it. */
export interface ExtraTab {
  /** Must contain a ":", which session names never do. */
  id: `${string}:${string}`;
  title: string;
  icon?: ReactNode;
  tooltip?: string;
  /** ✕ on the tab */
  onClose: () => void;
  /** `toolSlot` is a place in the bar for buttons of the active tab (use a portal). */
  render: (props: { visible: boolean; toolSlot: HTMLElement | null }) => ReactNode;
}

export interface TerminalHandle {
  /** Shows a session or an extra tab. */
  activate: (id: string) => void;
  /** Opens a new shell and optionally types a command into it. */
  newSession: (title: string, run?: string, cwd?: string) => Promise<void>;
  /** Shows a message above the terminal, null removes it. */
  showError: (message: string | null) => void;
}

export interface TerminalViewProps extends KisterminalOptions {
  /** Keep the view mounted and hide it with this: scrollback and focus survive. */
  visible?: boolean;
  menuItems?: MenuItem[];
  /** false = no "Maximize" button, for pages where the view fills the window anyway. */
  maximize?: boolean;
  /** true = a button on each tab that makes it small. Not on touch devices, too small for a finger. */
  minimizeTabs?: boolean;
  extraTabs?: ExtraTab[];
  /**
   * Address of a page that shows <TerminalPopup id> for this session. Without it
   * there is no button for a window of its own.
   */
  popupUrl?: (id: string) => string;
  /** Dialogs of the page that belong to the terminal; in here they also show in full screen. */
  children?: ReactNode;
}

const TerminalView = forwardRef<TerminalHandle, TerminalViewProps>(function TerminalView(
  { baseUrl, lang, onUnauthorized, ...props }, ref
) {
  return (
    <KisterminalProvider baseUrl={baseUrl} lang={lang} onUnauthorized={onUnauthorized}>
      <View {...props} handle={ref} />
    </KisterminalProvider>
  );
});
export default TerminalView;

const MINIMIZED_KEY = "kisterminal-minimized";
function loadMinimized(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(MINIMIZED_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch {
    return []; // storage blocked or broken
  }
}

/** What is left of the name on a minimized tab. Our names end in four characters that tell them apart. */
const shortName = (title: string) => /-([^-]{1,4})$/.exec(title)?.[1] ?? title.slice(0, 4);

const isExtra = (id: string | null) => !!id && id.includes(":");

function View({ visible = true, menuItems = [], maximize = true, minimizeTabs = false, extraTabs = [], popupUrl, children, handle }: TerminalViewProps & {
  handle: ForwardedRef<TerminalHandle>;
}) {
  const { t, get, post, time, user, host, exchangeDir } = useKisterminal();
  const [sessions, setSessions] = useState<TermSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Goes away by itself: a phone that wakes up often has no network for a moment. */
  const [listError, setListError] = useState<string | null>(null);
  const [closing, setClosing] = useState<TermSession | null>(null);
  /**
   * Sessions this browser has open. tmux may know more, from SSH or from before
   * a restart. Those are picked up on click only, otherwise every visit of the
   * page would grab all of them. The one used last is at the end.
   */
  const [opened, setOpened] = useState<string[]>([]);
  /** Not open either, and the tab is small. Remembered, so that a reload does not blow them up again. */
  const canMinimize = minimizeTabs && !isTouch();
  const [minimized, setMinimized] = useState(() => (canMinimize ? loadMinimized() : []));
  useEffect(() => {
    try {
      localStorage.setItem(MINIMIZED_KEY, JSON.stringify(minimized));
    } catch {
      /* then only until the next reload */
    }
  }, [minimized]);
  const [loaded, setLoaded] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [newMenu, setNewMenu] = useState(false);
  const [launchers, setLaunchers] = useState<Launcher[]>([]);
  const [toolSlot, setToolSlot] = useState<HTMLDivElement | null>(null);
  const touch = isTouch();

  /**
   * Two steps, because real full screen has a catch: the browser leaves it on
   * Esc, and Claude Code needs Esc. "Maximize" just fills the window and leaves
   * all keys to the shell. "Full screen" tries to keep Esc with the keyboard
   * lock, which needs a secure context.
   */
  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      navigator.keyboard?.unlock?.();
      document.exitFullscreen().catch(() => {});
    } else {
      pageRef.current
        ?.requestFullscreen()
        .then(() => navigator.keyboard?.lock?.(["Escape"]))
        .catch(() => {});
    }
  };

  useEffect(() => {
    const onChange = () => setFullscreen(!!pageRef.current && document.fullscreenElement === pageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  /**
   * The keyboard of a phone only shrinks the visual viewport, 100vh stays the
   * full height and the input line would lie below the keyboard. So keep the
   * height that is really visible in a CSS variable.
   */
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const apply = () => document.documentElement.style.setProperty("--kt-viewport-height", `${vv.height}px`);
    apply();
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    return () => {
      vv.removeEventListener("resize", apply);
      vv.removeEventListener("scroll", apply);
    };
  }, []);

  // Do not stay in full screen when the page switches away from the terminal
  useEffect(() => {
    if (!visible && document.fullscreenElement && document.fullscreenElement === pageRef.current) {
      document.exitFullscreen().catch(() => {});
    }
  }, [visible]);

  const refresh = useCallback(async () => {
    try {
      const list = await get<TermSession[]>("/sessions");
      setSessions(list);
      setListError(null);
      const alive = (prev: string[]) => (prev.every((id) => list.some((s) => s.id === id)) ? prev : prev.filter((id) => list.some((s) => s.id === id)));
      setOpened(alive);
      setMinimized(alive);
      setActiveId((cur) => (isExtra(cur) || list.some((s) => s.id === cur) ? cur : list[0]?.id ?? null));
    } catch (e) {
      setListError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, [get]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Let new sessions show up, also those started over SSH
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(refresh, 10000);
    return () => clearInterval(timer);
  }, [visible, refresh]);

  // Asked again whenever the menu opens: the list may have been edited meanwhile
  useEffect(() => {
    get<Launcher[]>("/launchers").then(setLaunchers).catch((e: Error) => newMenu && setError(e.message));
  }, [get, newMenu]);

  /** At first sight open the newest session that is not minimized, so the shell is back after a restart. */
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !visible || !sessions.length) return;
    autoOpened.current = true;
    const newest = sessions.filter((s) => !minimized.includes(s.id)).pop();
    if (!newest) return;
    setOpened((prev) => (prev.includes(newest.id) ? prev : [...prev, newest.id]));
    setActiveId((cur) => (isExtra(cur) ? cur : newest.id));
  }, [visible, sessions, minimized]);

  const openSession = (id: string) => {
    if (!isExtra(id)) setOpened((prev) => [...prev.filter((o) => o !== id), id]);
    setMinimized((prev) => prev.filter((m) => m !== id));
    setActiveId(id);
  };

  /** Puts a terminal away in this browser only, other devices keep showing it. Then comes the one used before. */
  const minimize = (id: string) => {
    const rest = opened.filter((o) => o !== id);
    setOpened(rest);
    setMinimized((prev) => [...prev.filter((m) => m !== id), id]);
    if (id === activeId) setActiveId(rest[rest.length - 1] ?? extraTabs[extraTabs.length - 1]?.id ?? id);
  };

  const newSession = async (title: string, run?: string, cwd?: string) => {
    setError(null);
    try {
      const { id } = await post<{ id: string }>("/sessions", { title, run, cwd, cols: 120, rows: 32 });
      setSessions(await get<TermSession[]>("/sessions"));
      openSession(id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useImperativeHandle(handle, () => ({ activate: openSession, newSession, showError: setError }));

  const onEnded = useCallback(
    (id: string) => {
      setOpened((prev) => prev.filter((o) => o !== id));
      void refresh();
    },
    [refresh]
  );

  // If the active tab is gone, move on to a session that is still alive
  const activeExists = extraTabs.some((x) => x.id === activeId) || sessions.some((s) => s.id === activeId);
  useEffect(() => {
    if (activeId && !activeExists) setActiveId(sessions[sessions.length - 1]?.id ?? null);
  }, [sessions, activeId, activeExists]);

  const kill = async (s: TermSession) => {
    setClosing(null);
    await post(`/sessions/${s.id}/kill`).catch(() => {});
    setSessions((prev) => prev.filter((x) => x.id !== s.id));
    onEnded(s.id);
  };

  /** Closes the tab and leaves the shell running, the usual case with Claude Code. */
  const detach = async (s: TermSession) => {
    setClosing(null);
    onEnded(s.id);
    await post(`/sessions/${s.id}/detach`).catch(() => {});
    void refresh();
  };

  /**
   * Moves the active session into a window of its own. The tab here is closed:
   * two windows on one session would fight over its size.
   */
  const active = sessions.find((s) => s.id === activeId && opened.includes(s.id)) ?? null;
  const asleep = sessions.filter((s) => !opened.includes(s.id)).length;
  const popOut = (s: TermSession) => {
    if (!window.open(popupUrl!(s.id), `term-${s.id}`, "popup,width=1100,height=720")) {
      setError(t.popupBlocked);
      return;
    }
    setOpened((prev) => prev.filter((o) => o !== s.id));
  };

  const notify = (event: string, id: string) => window.dispatchEvent(new CustomEvent(event, { detail: id }));
  const closeX = (onClose: () => void) => (
    <X
      size={13}
      className="kt-tab-x"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    />
  );

  return (
    <div
      ref={pageRef}
      className={"kt-page" + (maximized && !fullscreen ? " kt-maximized" : "")}
      style={{ display: visible ? "flex" : "none" }}
    >
      <div className="kt-bar">
        <TerminalSquare size={17} color="var(--kt-accent)" />
        <div className="kt-tabs">
          {sessions.map((s) => {
            const isOpen = opened.includes(s.id);
            if (!isOpen && minimized.includes(s.id)) {
              return (
                <button
                  key={s.id}
                  className="kt-tab kt-sleeping kt-minimized"
                  onClick={() => openSession(s.id)}
                  title={`${s.title} · ${t.since(s.cwd, time(s.createdAt))} · ${t.sleeping}`}
                >
                  {shortName(s.title)}
                </button>
              );
            }
            return (
              <button
                key={s.id}
                className={"kt-tab" + (s.id === activeId && isOpen ? " kt-active" : "") + (isOpen ? "" : " kt-sleeping")}
                onClick={() => openSession(s.id)}
                title={t.since(s.cwd, time(s.createdAt)) + (isOpen ? "" : ` · ${t.sleeping}`)}
              >
                {!isOpen && <Moon size={11} />}
                <span>{s.title}</span>
                {isOpen && canMinimize && (
                  <span
                    className="kt-tab-min"
                    title={t.minimize}
                    onClick={(e) => {
                      e.stopPropagation();
                      minimize(s.id);
                    }}
                  >
                    <Minus size={13} />
                  </span>
                )}
                {closeX(() => setClosing(s))}
              </button>
            );
          })}
          {extraTabs.map((x) => (
            <button
              key={x.id}
              className={"kt-tab" + (x.id === activeId ? " kt-active" : "")}
              onClick={() => setActiveId(x.id)}
              title={x.tooltip}
            >
              {x.icon}
              <span>{x.title}</span>
              {closeX(x.onClose)}
            </button>
          ))}
        </div>
        <div className="kt-bar-slot" ref={setToolSlot} />
        {active && (
          <>
            <button className="kt-btn kt-sm kt-icon" onClick={() => notify(UPLOAD_EVENT, active.id)} title={t.upload(exchangeDir)}>
              <Paperclip size={13} />
            </button>
            <button className="kt-btn kt-sm kt-icon" onClick={() => notify(DOWNLOAD_EVENT, active.id)} title={t.download(exchangeDir)}>
              <Download size={13} />
            </button>
            {!touch && popupUrl && (
              <button className="kt-btn kt-sm kt-icon" onClick={() => popOut(active)} title={t.popOut}>
                <ExternalLink size={13} />
              </button>
            )}
          </>
        )}
        <div className="kt-new">
          <button
            className={"kt-btn kt-sm" + (newMenu ? " kt-primary" : "")}
            onClick={() => setNewMenu((v) => !v)}
            title={[...launchers, ...menuItems].map((l) => l.label).join(", ")}
          >
            <Plus size={13} /> {t.newSession}
          </button>
          {newMenu && (
            <>
              <div className="kt-new-shade" onClick={() => setNewMenu(false)} />
              <div className="kt-new-menu" onClick={() => setNewMenu(false)}>
                {launchers.map((l, i) => (
                  <button key={i} onClick={() => newSession(l.label, l.command, l.cwd)} title={l.tooltip ?? l.command}>
                    <LauncherIcon name={l.icon} /> {l.label}
                  </button>
                ))}
                {menuItems.map((m) => (
                  <button key={m.label} onClick={m.onSelect} title={m.tooltip}>
                    {m.icon} {m.label}
                  </button>
                ))}
                <hr />
                <button onClick={refresh}>
                  <RefreshCw size={14} /> {t.reload}
                </button>
              </div>
            </>
          )}
        </div>
        {maximize && (
          <button
            className={"kt-btn kt-sm kt-icon" + (maximized ? " kt-primary" : "")}
            onClick={() => setMaximized((v) => !v)}
            title={maximized ? t.restore : t.maximize}
          >
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        )}
        {/* Safari on the iPhone has no full screen for elements, and on the iPad it
            leaves it as soon as the keyboard opens. "Maximize" is enough there. */}
        {document.fullscreenEnabled && !touch && (
          <button
            className={"kt-btn kt-sm kt-icon" + (fullscreen ? " kt-primary" : "")}
            onClick={toggleFullscreen}
            title={fullscreen ? t.leaveFullscreen : t.fullscreen}
          >
            {fullscreen ? <Shrink size={13} /> : <Expand size={13} />}
          </button>
        )}
      </div>

      {(error ?? listError) && <div className="kt-card kt-error">{error ?? listError}</div>}

      {loaded && !sessions.length && !extraTabs.length && (
        <div className="kt-card kt-empty">
          <div>{t.noShell}</div>
          <div className="kt-start">
            {launchers.map((l, i) => (
              <button key={i} className="kt-btn" onClick={() => newSession(l.label, l.command, l.cwd)} title={l.tooltip ?? l.command}>
                <LauncherIcon name={l.icon} /> {l.label}
              </button>
            ))}
          </div>
          <div className="kt-muted">{t.noShellHint(user, host)}</div>
        </div>
      )}

      {sessions
        .filter((s) => opened.includes(s.id))
        .map((s) => (
          <TermPane key={s.id} session={s} visible={visible && s.id === activeId} onEnded={onEnded} />
        ))}

      {extraTabs.map((x) => (
        <Fragment key={x.id}>{x.render({ visible: visible && x.id === activeId, toolSlot })}</Fragment>
      ))}

      {loaded && asleep > 0 && !active && !extraTabs.some((x) => x.id === activeId) && (
        <div className="kt-card kt-empty">
          <div>{t.background(asleep)}</div>
          <div className="kt-muted">{t.backgroundHint}</div>
        </div>
      )}

      {children}

      {closing && (
        <div className="kt-overlay" onClick={() => setClosing(null)}>
          <div className="kt-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <h3>{t.closeTitle(closing.title)}</h3>
            <p>{t.closeText}</p>
            <div className="kt-actions">
              <button className="kt-btn" onClick={() => setClosing(null)}>{t.cancel}</button>
              <button className="kt-btn kt-primary" onClick={() => detach(closing)}>
                <Unplug size={13} /> {t.detach}
              </button>
              <button className="kt-btn kt-danger" onClick={() => kill(closing)}>
                <X size={13} /> {t.end}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A single session alone in a window: no tabs, no bar, just the shell. When the
 * session ends or is detached, the window closes.
 */
export function TerminalPopup({ id, appName, ...options }: KisterminalOptions & { id: string; appName?: string }) {
  return (
    <KisterminalProvider {...options}>
      <Popup id={id} appName={appName} />
    </KisterminalProvider>
  );
}

function Popup({ id, appName }: { id: string; appName?: string }) {
  const { t, get } = useKisterminal();
  const [session, setSession] = useState<TermSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get<TermSession[]>("/sessions")
      .then((list) => {
        const s = list.find((x) => x.id === id);
        if (!s) return setError(t.gone);
        document.title = appName ? `${s.title} · ${appName}` : s.title;
        setSession(s);
      })
      .catch((e) => setError((e as Error).message));
  }, [id, get, t, appName]);

  const onEnded = useCallback(() => window.close(), []);

  return (
    <div className="kt-page kt-popup">
      {error && <div className="kt-card kt-empty">{error}</div>}
      {session && <TermPane session={session} visible onEnded={onEnded} />}
    </div>
  );
}
