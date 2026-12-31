import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { defaultAgents, type Agent } from "./agents/index.js";
import { TermError } from "./errors.js";
import { Exchange } from "./exchange.js";
import { localHost, run, type Host } from "./host.js";
import { cleanLaunchers, DEFAULT_LAUNCHERS, type Launcher } from "./launchers.js";
import { Sessions } from "./terminal.js";

export { claudeCode, type Agent, type CodeText, type TmuxSession } from "./agents/index.js";
export { DEFAULT_LAUNCHERS, type Launcher } from "./launchers.js";
export { containerHost, localHost, type Host } from "./host.js";
export { TermError, type ErrorCode } from "./errors.js";
export type { SessionInfo, SessionOptions } from "./terminal.js";
export type { FileEntry, Listing } from "./exchange.js";

export interface TerminalOptions {
  /**
   * Decides who gets a shell. Asked for every request and every WebSocket. There
   * is no default on purpose: whoever passes `() => true` should know that this
   * opens a shell to everybody who can reach the port.
   */
  authorize: (req: IncomingMessage) => boolean | Promise<boolean>;
  /** Where the shells run: `localHost()` (default) or `containerHost({ user })`. */
  host?: Host;
  /** URL prefix of all endpoints. */
  basePath?: string;
  /**
   * tmux socket name. The default keeps a tmux server of its own, because the
   * bundled tmux.conf switches off prefix and status line for the whole server.
   * `null` shares the user's default server, sessions started over SSH show up too.
   */
  tmuxSocket?: string | null;
  /** Path *on the host* of another tmux.conf. By default the bundled one is used. */
  tmuxConf?: string | null;
  /**
   * The "New" menu, Claude Code and Shell by default. A function is asked every
   * time the menu opens, so a file can be edited without a restart.
   */
  launchers?: Launcher[] | (() => Launcher[] | Promise<Launcher[]>);
  /**
   * Programs whose code blocks get copy buttons, `[claudeCode()]` by default. Use
   * `claudeCode({ dir })` if its folder is elsewhere, `[]` for no buttons.
   */
  agents?: Agent[];
  /** Folder in the user's home for uploads and downloads. */
  exchangeDir?: string;
  maxUploadBytes?: number;
  maxSessions?: number;
  /**
   * More origins that may connect, e.g. "https://home.example". Needed behind a
   * proxy that does not pass on the Host header.
   */
  allowedOrigins?: string[];
  /** Log key events of pages opened with `?keydebug`. That includes what is typed. */
  keyDebug?: boolean;
}

export interface TerminalServer {
  /** Request handler for `node:http`, Express and Connect. */
  handler: (req: IncomingMessage, res: ServerResponse, next?: (err?: unknown) => void) => void;
  /** Call from the server's "upgrade" event. false = not for the terminal. */
  handleUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean;
}

const MAX_JSON = 64 * 1024;

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parsed = (req as { body?: unknown }).body; // express.json() was here first
  if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
  let raw = "";
  for await (const chunk of req.setEncoding("utf8")) {
    raw += chunk;
    if (raw.length > MAX_JSON) throw new TermError("too_large");
  }
  try {
    return (JSON.parse(raw || "{}") as Record<string, unknown>) ?? {};
  } catch {
    return {};
  }
}

/** null for request targets like "//" that would make `new URL` throw. */
function parseUrl(raw: string | undefined): URL | null {
  try {
    return new URL(raw || "/", "http://localhost");
  } catch {
    return null;
  }
}

export function createTerminal(options: TerminalOptions): TerminalServer {
  const host = options.host ?? localHost();
  const base = (options.basePath ?? "/api/term").replace(/\/+$/, "");
  const exchangeDir = options.exchangeDir ?? "exchange";
  const exchange = new Exchange(host, {
    dir: exchangeDir,
    maxUploadBytes: options.maxUploadBytes ?? 10 * 1024 ** 3,
  });
  const sessions = new Sessions(host, {
    tmuxSocket: options.tmuxSocket === undefined ? "kisterminal" : options.tmuxSocket,
    tmuxConf: options.tmuxConf ?? null,
    agents: options.agents ?? defaultAgents(),
    maxSessions: options.maxSessions ?? 8,
    keyDebug: options.keyDebug ?? false,
  });
  const wss = new WebSocketServer({ noServer: true });

  /**
   * A login cookie is also sent by pages of other apps on the same machine (same
   * site, other port), and WebSockets know no same-origin policy. So compare the
   * origin. Requests without one do not come from a page.
   */
  const originOk = (req: IncomingMessage) => {
    const origin = req.headers.origin;
    if (!origin || options.allowedOrigins?.includes(origin)) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  };

  let info: Promise<{ user: string; host: string; exchangeDir: string }> | null = null;
  const getInfo = () =>
    (info ??= run(host, ["sh", "-c", "id -un; uname -n"]).then(({ out }) => {
      const [user = "", name = ""] = out.trim().split("\n");
      if (!user) info = null;
      return { user, host: name, exchangeDir: `~/${exchangeDir}` };
    }));

  const getLaunchers = async () => {
    const { launchers } = options;
    if (typeof launchers !== "function") return cleanLaunchers(launchers ?? DEFAULT_LAUNCHERS);
    try {
      return cleanLaunchers(await launchers());
    } catch (e) {
      console.warn(`[kisterminal] launchers: ${(e as Error).message}, using the default`);
      return DEFAULT_LAUNCHERS;
    }
  };

  const json = (res: ServerResponse, body: unknown, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };

  /** Returns false when there is no such endpoint. */
  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname.slice(base.length);
    const q = url.searchParams;
    const session = /^\/sessions\/([^/]+)\/(kill|detach)$/.exec(path);
    if (req.method === "GET") {
      if (path === "/info") json(res, await getInfo());
      else if (path === "/launchers") json(res, await getLaunchers());
      else if (path === "/sessions") json(res, await sessions.list());
      else if (path === "/files") json(res, await exchange.list(q.get("path") ?? ""));
      else if (path === "/download") await exchange.send(res, q.get("path"), q.get("inline") === "1");
      else return false;
    } else if (req.method === "POST") {
      if (path === "/sessions") json(res, { id: await sessions.create(await readJson(req)) });
      else if (path === "/upload") json(res, { path: await exchange.save(req, q.get("name") ?? "") });
      else if (session?.[2] === "kill") json(res, { ok: await sessions.kill(session[1]) });
      else if (session?.[2] === "detach") json(res, { ok: sessions.detach(session[1]) });
      else return false;
    } else return false;
    return true;
  }

  return {
    handler(req, res, next) {
      // Express strips the mount path from req.url
      const url = parseUrl((req as { originalUrl?: string }).originalUrl ?? req.url);
      const notFound = () => (next ? next() : json(res, { error: "Not found" }, 404));
      if (!url?.pathname.startsWith(`${base}/`)) return void notFound();
      (async () => {
        if (!(await options.authorize(req))) return json(res, { error: "Not logged in", code: "unauthorized" }, 401);
        if (req.method !== "GET" && !originOk(req)) return json(res, { error: "Foreign origin", code: "origin" }, 403);
        if (!(await route(req, res, url))) notFound();
      })().catch((e: Error) => {
        if (!(e instanceof TermError)) console.error("[kisterminal]", e);
        if (res.headersSent) return void res.destroy();
        const [status, code] = e instanceof TermError ? [e.status, e.code] : [500, "failed"];
        json(res, { error: e.message, code }, status);
      });
    },

    handleUpgrade(req, socket, head) {
      const url = parseUrl(req.url);
      if (url?.pathname !== `${base}/ws`) return false;
      const reject = (status: string) => {
        socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
        socket.destroy();
      };
      socket.on("error", () => {}); // the browser may be gone before we answer
      (async () => {
        // Upgrades bypass every middleware, so this check is the only one
        if (!(await options.authorize(req))) return reject("401 Unauthorized");
        if (!originOk(req)) return reject("403 Forbidden");
        const q = url.searchParams;
        const session = await sessions.open(q.get("id") ?? "", q.get("cols"), q.get("rows"));
        if (!session) return reject("404 Not Found");
        wss.handleUpgrade(req, socket, head, (ws) => sessions.connect(ws, session));
      })().catch((e: Error) => {
        console.warn(`[kisterminal] opening ${url.searchParams.get("id")} failed: ${e.message}`);
        reject("503 Service Unavailable");
      });
      return true;
    },
  };
}
