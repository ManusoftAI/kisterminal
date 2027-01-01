/** The web server: login, the page itself, and everything else goes to kisterminal-server. */
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { hostname } from "node:os";
import { extname, join } from "node:path";
import { createTerminal, DEFAULT_LAUNCHERS } from "kisterminal-server";
import { readConfig, readSecret } from "./config.mjs";
import { createLogin } from "./login.mjs";

const PAGE = join(import.meta.dirname, "../web/dist");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2",
};
const HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

async function readJson(req) {
  let raw = "";
  for await (const chunk of req.setEncoding("utf8")) if ((raw += chunk).length > 4096) return {};
  try {
    return JSON.parse(raw) ?? {};
  } catch {
    return {};
  }
}

export function createApp(config, { getSecret = readSecret } = {}) {
  const login = createLogin({ getSecret, port: config.port });
  const terminal = createTerminal({
    authorize: login.isLoggedIn,
    tmuxSocket: config.tmuxSocket,
    exchangeDir: config.exchangeDir,
    maxSessions: config.maxSessions,
    allowedOrigins: config.allowedOrigins,
    // Read every time the menu opens, so an edited config.json counts at once
    launchers: () => readConfig().menu ?? DEFAULT_LAUNCHERS,
  });

  const json = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const session = (loggedIn) => ({ loggedIn, language: config.language, ...(loggedIn && { host: hostname(), minimizeTabs: config.minimizeTabs }) });

  async function api(req, res, path) {
    if (path === "/api/session" && req.method === "GET") {
      login.renew(req, res);
      return json(res, 200, session(login.isLoggedIn(req)));
    }
    // A form of another page cannot send this type without asking first (CORS)
    if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) return json(res, 404, {});
    if (path === "/api/login") {
      const status = await login.login(req, res, (await readJson(req)).password);
      return json(res, status, session(status === 200));
    }
    if (path === "/api/logout") {
      login.logout(req, res);
      return json(res, 200, session(false));
    }
    json(res, 404, {});
  }

  function page(req, res, path) {
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, {});
    // Names of the build only, so no path can lead anywhere else
    const name = /^\/((?:assets\/)?[\w-][\w.-]*)$/.exec(path)?.[1];
    const found = name && existsSync(join(PAGE, name)) && TYPES[extname(name)] ? name : "index.html";
    if (path !== "/" && found === "index.html") return json(res, 404, {});
    res.writeHead(200, {
      "Content-Type": TYPES[extname(found)],
      "Cache-Control": found.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    });
    createReadStream(join(PAGE, found)).on("error", () => res.destroy()).pipe(res);
  }

  const server = createServer((req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    terminal.handler(req, res, () => {
      const path = (req.url ?? "/").split("?")[0];
      if (!path.startsWith("/api/")) return page(req, res, path);
      api(req, res, path).catch((e) => {
        console.error("[kisterminal]", e);
        if (!res.headersSent) json(res, 500, {});
      });
    });
  });
  server.on("upgrade", (req, socket, head) => terminal.handleUpgrade(req, socket, head) || socket.destroy());
  server.requestTimeout = 0; // a large upload may take longer than the default of five minutes
  return server;
}
