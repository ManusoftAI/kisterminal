// Development page, not a product: it has NO login and only listens on 127.0.0.1.
//   HOST_USER=<name>  open the shells on the Docker host (needs --privileged --pid=host)
//   otherwise         open them right here
//   LAUNCHERS=<file>  JSON list for the "New" menu
import { createReadStream, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { claudeCode, containerHost, createTerminal, localHost } from "webterm-server";

const { HOST_USER, PORT = "8099", CLAUDE_DIR, LAUNCHERS, STATIC = join(import.meta.dirname, "dist") } = process.env;
const term = createTerminal({
  authorize: () => true,
  host: HOST_USER ? containerHost({ user: HOST_USER }) : localHost(),
  tmuxSocket: "webterm-dev",
  agents: [claudeCode({ dir: CLAUDE_DIR })],
  launchers: LAUNCHERS ? async () => JSON.parse(await readFile(LAUNCHERS, "utf8")) : undefined,
  keyDebug: true,
});
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

const server = createServer((req, res) =>
  term.handler(req, res, () => {
    const path = normalize(new URL(req.url, "http://x").pathname);
    const file = join(STATIC, path);
    const found = extname(path) && existsSync(file) ? file : join(STATIC, "index.html");
    res.setHeader("Content-Type", TYPES[extname(found)] ?? "application/octet-stream");
    createReadStream(found).pipe(res);
  })
);
server.on("upgrade", (req, socket, head) => term.handleUpgrade(req, socket, head) || socket.destroy());
server.listen(Number(PORT), "127.0.0.1", () => console.log(`http://127.0.0.1:${PORT}`));
