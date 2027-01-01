import { randomUUID } from "node:crypto";
import { chmodSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { spawn as spawnPty, type IPty } from "node-pty";
import { WebSocket } from "ws";
import type { Agent } from "./agents/index.js";
import { TermError } from "./errors.js";
import { hostEnv, run, shellQuote, type Host } from "./host.js";
import { TranscriptFeed } from "./transcript.js";

// The npm package of node-pty 1.1.0 forgets that this program has to be executable:
// on a Mac no shell opens without it ("posix_spawnp failed")
if (process.platform === "darwin") {
  try {
    const pty = dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
    chmodSync(join(pty, "prebuilds", `darwin-${process.arch}`, "spawn-helper"), 0o755);
  } catch {
    /* compiled here, or the folder belongs to somebody else */
  }
}

/** Kept per session so that a reconnect can rebuild the screen. */
const SCROLLBACK_BYTES = 768 * 1024;
/** Collect output for a moment: Claude Code redraws the screen very often. */
const FLUSH_MS = 16;

export interface SessionInfo {
  id: string;
  title: string;
  createdAt: number;
  cols: number;
  rows: number;
  clients: number;
  cwd: string;
  /** Is a PTY of this server attached to the tmux session right now? */
  attached: boolean;
  windows: number;
}

interface Session {
  id: string;
  pty: IPty;
  cols: number;
  rows: number;
  /** Ring buffer of whole chunks (never cut inside an escape sequence). */
  chunks: string[];
  chunkBytes: number;
  clients: Set<WebSocket>;
  code: TranscriptFeed;
}

export interface SessionOptions {
  title?: string;
  /** Start folder, "~" works. The home folder by default. */
  cwd?: string;
  cols?: number;
  rows?: number;
  /** Typed into the shell once it is up, e.g. "claude". */
  run?: string;
}

export interface SessionsConfig {
  tmuxSocket: string | null;
  tmuxConf: string | null;
  agents: Agent[];
  maxSessions: number;
  keyDebug: boolean;
}

/** Session names are the identity, they have to pass through commands unquoted. */
const SAFE_SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const SEP = "\t";
const FORMAT = ["#{session_name}", "#{session_created}", "#{session_path}", "#{session_windows}"].join(SEP);

/** "=name" is an exact match in tmux, a plain name would match prefixes too. */
const target = (name: string) => `=${name}`;
/** send-keys wants a pane: "name:" is the active one. "=" is not allowed here. */
const paneTarget = (name: string) => `${name}:`;

const clamp = (n: unknown, min: number, max: number, fallback: number) =>
  Math.min(Math.max(Math.round(Number(n)) || fallback, min), max);

/** Turns a title into a name tmux accepts (no "." and no ":"). */
function sessionName(title: string): string {
  const slug =
    title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "shell";
  return `${slug}-${randomUUID().slice(0, 4)}`;
}

/** Start folder for the shell. Quoted, "~" would be an ordinary character. */
function shellFolder(cwd: string): string {
  const [, rest] = /^~(?:$|\/)(.*)$/.exec(cwd) ?? [];
  if (rest === undefined) return cwd ? shellQuote(cwd) : '"$HOME"';
  return rest ? `"$HOME"/${shellQuote(rest)}` : '"$HOME"';
}

function sendJson(ws: WebSocket, msg: unknown) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

/**
 * Every shell runs in a tmux session on the host; the PTY here is only a tmux
 * *client*. A restart or crash of this server merely detaches it: the shell, and
 * the Claude Code in it, keeps running and is picked up again when reopened.
 *
 * So tmux knows the truth about sessions, `local` only holds the attached ones.
 * Sessions are created through the PTY only (see Host.terminal); everything else
 * (ls, kill-session, send-keys) is a short-lived client.
 */
export class Sessions {
  private local = new Map<string, Session>();
  private confArgs: Promise<string[]> | null = null;
  private socketArgs: string[];

  constructor(private host: Host, private cfg: SessionsConfig) {
    if (cfg.tmuxSocket !== null && !SAFE_SESSION.test(cfg.tmuxSocket)) throw new Error("Invalid tmux socket name");
    this.socketArgs = cfg.tmuxSocket === null ? [] : ["-L", cfg.tmuxSocket];
  }

  private tmux(...args: string[]) {
    return run(this.host, ["tmux", ...this.socketArgs, ...args]);
  }

  /**
   * tmux needs the configuration as a file on the host, which may not see the
   * files of this package. So write it there. Without it tmux still starts, just
   * with its defaults (Ctrl+B taken, a status line, no scrolling by wheel).
   */
  private tmuxConfArgs(): Promise<string[]> {
    this.confArgs ??= (async () => {
      if (this.cfg.tmuxConf !== null) return ["-f", this.cfg.tmuxConf];
      const conf = await readFile(new URL("../config/tmux.conf", import.meta.url), "utf8");
      const script =
        'd="${XDG_CACHE_HOME:-$HOME/.cache}/kisterminal" && mkdir -p "$d" && cat > "$d/tmux.conf.$$" && ' +
        'mv "$d/tmux.conf.$$" "$d/tmux.conf" && printf %s "$d/tmux.conf"';
      const { out, err, code } = await run(this.host, ["sh", "-c", script], conf);
      if (code === 0 && out.startsWith("/")) return ["-f", out];
      console.warn(`[kisterminal] could not install tmux.conf, tmux uses its defaults: ${err.trim()}`);
      this.confArgs = null; // try again next time
      return [];
    })();
    return this.confArgs;
  }

  async list(): Promise<SessionInfo[]> {
    const { out, code } = await this.tmux("ls", "-F", FORMAT);
    if (code !== 0) return []; // no tmux server means no sessions
    return out
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name, created, cwd, windows] = line.split(SEP);
        const local = this.local.get(name);
        return {
          id: name,
          title: name,
          createdAt: (parseInt(created, 10) || 0) * 1000,
          cols: local?.cols ?? 0,
          rows: local?.rows ?? 0,
          clients: local?.clients.size ?? 0,
          cwd: cwd || "~",
          attached: !!local,
          windows: parseInt(windows, 10) || 1,
        };
      })
      .filter((s) => SAFE_SESSION.test(s.id))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  private async exists(name: string): Promise<boolean> {
    return (await this.tmux("has-session", "-t", target(name))).code === 0;
  }

  private async panePids(name: string): Promise<number[]> {
    const { out } = await this.tmux("list-panes", "-s", "-t", target(name), "-F", "#{pane_pid}");
    return out.split("\n").map(Number).filter((pid) => pid > 0);
  }

  async create(opts: SessionOptions): Promise<string> {
    const name = sessionName(String(opts.title ?? "").trim() || "Shell");
    const cwd = String(opts.cwd ?? "").trim();
    await this.attachPty(name, opts.cols, opts.rows, cwd);
    const command = String(opts.run ?? "").trim();
    if (command) void this.typeWhenReady(name, command);
    return name;
  }

  /** The tmux server needs a moment; before that send-keys would go nowhere. */
  private async typeWhenReady(name: string, command: string) {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (!this.local.has(name)) return;
      if (await this.exists(name)) {
        await this.tmux("send-keys", "-t", paneTarget(name), command, "Enter");
        return;
      }
    }
  }

  private async attachPty(name: string, cols: unknown, rows: unknown, cwd = ""): Promise<Session> {
    if (this.local.size >= this.cfg.maxSessions) throw new TermError("too_many_sessions");
    const conf = (await this.tmuxConfArgs()).map(shellQuote).join(" ");
    // Two browsers may ask for the same session at once
    const existing = this.local.get(name);
    if (existing) return existing;

    // `new-session -A` creates or attaches, the same line does both
    const script = [
      "export TERM=xterm-256color COLORTERM=truecolor",
      '[ -n "$LANG" ] || export LANG=C.UTF-8',
      `exec tmux ${this.socketArgs.join(" ")} ${conf} new-session -A -s ${shellQuote(name)} -c ${shellFolder(cwd)}`,
    ].join("; ");
    const [file, ...args] = this.host.terminal(script);
    const size = { cols: clamp(cols, 20, 500, 120), rows: clamp(rows, 5, 200, 32) };
    const pty = spawnPty(file, args, { name: "xterm-256color", ...size, cwd: "/", env: hostEnv() });

    const session: Session = {
      id: name,
      pty,
      ...size,
      chunks: [],
      chunkBytes: 0,
      clients: new Set(),
      code: new TranscriptFeed(this.cfg.agents, { name, panePids: () => this.panePids(name) }, (update) => {
        for (const ws of session.clients) sendJson(ws, { t: "code", ...update });
      }),
    };
    this.local.set(name, session);

    let pending = "";
    let timer: NodeJS.Timeout | null = null;
    const flush = () => {
      timer = null;
      if (!pending) return;
      const data = pending;
      pending = "";
      session.chunks.push(data);
      session.chunkBytes += data.length;
      while (session.chunkBytes > SCROLLBACK_BYTES && session.chunks.length > 1) {
        session.chunkBytes -= session.chunks.shift()!.length;
      }
      for (const ws of session.clients) sendJson(ws, { t: "out", d: data });
      if (session.clients.size) session.code.poke();
    };
    pty.onData((d) => {
      pending += d;
      timer ??= setTimeout(flush, FLUSH_MS);
    });
    pty.onExit(({ exitCode, signal }) => {
      if (timer) clearTimeout(timer);
      flush();
      session.code.stop();
      // After detach + reopen the name may already belong to a new PTY
      if (this.local.get(name) === session) this.local.delete(name);
      for (const ws of session.clients) {
        sendJson(ws, { t: "exit", code: exitCode, signal });
        ws.close(1000, "session ended");
      }
      session.clients.clear();
    });
    return session;
  }

  /** Ends the tmux session for good, with everything in it. */
  async kill(id: string): Promise<boolean> {
    if (!SAFE_SESSION.test(id)) return false;
    const local = this.local.get(id);
    const { code } = await this.tmux("kill-session", "-t", target(id));
    if (local) {
      this.local.delete(id);
      try {
        local.pty.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }
    return code === 0 || !!local;
  }

  /** Only lets go of this server's client, the shell keeps running on the host. */
  detach(id: string): boolean {
    const local = this.local.get(id);
    if (!local) return false;
    this.local.delete(id);
    try {
      local.pty.kill("SIGHUP");
    } catch {
      /* already gone */
    }
    for (const ws of local.clients) {
      sendJson(ws, { t: "detached" });
      ws.close(1000, "detached");
    }
    local.clients.clear();
    return true;
  }

  /**
   * The session for a WebSocket. One this server does not know yet (restart, or
   * started over SSH) is adopted silently.
   */
  async open(id: string, cols?: string | null, rows?: string | null): Promise<Session | null> {
    if (!SAFE_SESSION.test(id)) return null;
    const local = this.local.get(id);
    if (local) return local;
    return (await this.exists(id)) ? this.attachPty(id, cols, rows) : null;
  }

  /** The PTY outlives the socket: closing the browser does not end the shell. */
  connect(ws: WebSocket, session: Session) {
    session.clients.add(ws);
    sendJson(ws, {
      t: "attach", id: session.id, cols: session.cols, rows: session.rows, history: session.chunks.join(""),
    });
    sendJson(ws, { t: "code", ...session.code.snapshot() });
    session.code.poke();

    ws.on("message", (raw) => {
      let msg: { t?: string; d?: string; cols?: number; rows?: number };
      try {
        msg = JSON.parse(raw.toString()) ?? {};
      } catch {
        return;
      }
      try {
        if (msg.t === "in" && typeof msg.d === "string") {
          session.pty.write(msg.d);
        } else if (msg.t === "ping") {
          sendJson(ws, { t: "pong" }); // a phone that wakes up asks whether the connection still exists
        } else if (msg.t === "dbg" && typeof msg.d === "string") {
          if (this.cfg.keyDebug) console.log("[keydebug]", msg.d.slice(0, 400));
        } else if (msg.t === "resize" && msg.cols && msg.rows) {
          const cols = clamp(msg.cols, 20, 500, session.cols);
          const rows = clamp(msg.rows, 5, 200, session.rows);
          if (cols === session.cols && rows === session.rows) return;
          session.cols = cols;
          session.rows = rows;
          session.pty.resize(cols, rows);
        }
      } catch {
        /* the PTY has just ended */
      }
    });
    const leave = () => session.clients.delete(ws);
    ws.on("close", leave);
    ws.on("error", leave);
  }
}
