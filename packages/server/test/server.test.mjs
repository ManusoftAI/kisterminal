// Needs tmux, bash and python3. Everything happens in a temporary home folder.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { WebSocket } from "ws";

const home = realpathSync(mkdtempSync(join(tmpdir(), "kisterminal-"))); // on a Mac the temporary folder is a link
process.env.HOME = home;
process.env.SECRET_PASSWORD = "do-not-leak";
delete process.env.XDG_CACHE_HOME;
const { createTerminal, containerHost, claudeCode, DEFAULT_LAUNCHERS } = await import("../dist/index.js");

const claudeDir = join(home, ".claude");
const socket = `kisterminal-test-${process.pid}`;
let menu = () => DEFAULT_LAUNCHERS;
/** A second program that does not note its tmux session, only knows the processes. */
const otherLog = join(home, "other.log");
let otherPid = 0;
const other = {
  name: "other",
  running: async (s) => (otherPid && (await s.panePids()).includes(otherPid) ? "log" : null),
  transcript: async () => otherLog,
  parse: (line) => [{ id: line.toString(), text: "```\n" + line + "\n```" }],
};
const term = createTerminal({
  authorize: (req) => req.headers.authorization === "yes" || new URL(req.url, "http://x").searchParams.get("key") === "yes",
  tmuxSocket: socket,
  launchers: () => menu(),
  agents: [claudeCode({ dir: claudeDir }), other],
  maxUploadBytes: 1000,
  maxSessions: 2,
});
const server = createServer(term.handler);
server.on("upgrade", (req, s, head) => term.handleUpgrade(req, s, head) || s.destroy());
let base;
before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  try {
    execFileSync("tmux", ["-L", socket, "kill-server"], { stdio: "ignore" });
  } catch {}
  server.closeAllConnections();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

const call = (path, init = {}) =>
  fetch(`${base}/api/term${path}`, { ...init, headers: { authorization: "yes", ...init.headers } });
const post = (path, body = {}) =>
  call(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

async function until(fn, what, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const v = await fn();
    if (v) return v;
  }
  assert.fail(`timeout: ${what}`);
}

function connect(id, headers = {}) {
  const ws = new WebSocket(`${base.replace("http", "ws")}/api/term/ws?id=${id}&key=yes&cols=100&rows=30`, { headers });
  const c = { ws, out: "", msgs: [], send: (m) => ws.send(JSON.stringify(m)) };
  ws.on("message", (raw) => {
    const m = JSON.parse(raw);
    c.msgs.push(m);
    if (m.t === "attach") c.out += m.history;
    if (m.t === "out") c.out += m.d;
  });
  c.ready = new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  return c;
}

test("rejects strangers and foreign origins", async () => {
  assert.equal((await fetch(`${base}/api/term/sessions`)).status, 401);
  assert.equal((await fetch(`${base}/elsewhere`)).status, 404);
  assert.equal((await call("/sessions", { method: "POST", headers: { origin: "http://evil.example" } })).status, 403);
  assert.equal((await call("/upload?name=x", { method: "POST", body: "x", headers: { origin: "null" } })).status, 403);
  await assert.rejects(connect("nope").ready, /404/);
  await assert.rejects(connect("nope", { origin: "http://127.0.0.1:1" }).ready, /403/);
  const noKey = new WebSocket(`${base.replace("http", "ws")}/api/term/ws?id=x`);
  await assert.rejects(new Promise((r, j) => noKey.on("open", r).on("error", j)), /401/);
});

test("survives malformed request targets", async () => {
  const { port } = server.address();
  const status = (path, headers) =>
    new Promise((resolve) => {
      const req = request({ port, host: "127.0.0.1", path, headers }, (res) => resolve(res.resume().statusCode));
      req.on("error", () => resolve(0));
      req.end();
    });
  await status("//");
  await status("//", { Connection: "Upgrade", Upgrade: "websocket" });
  assert.equal((await call("/info")).status, 200);
});

test("a session: run, type, detach, adopt, kill", async () => {
  const { id } = await (await post("/sessions", { title: "Größe: Test", run: "echo started-$((40+2))" })).json();
  assert.match(id, /^[a-z0-9-]+-[0-9a-f]{4}$/);
  const a = connect(id);
  await a.ready;
  await until(() => a.out.includes("started-42"), "start command");
  a.send({ t: "in", d: 'tty; stty size; echo "[$SECRET_PASSWORD]"\r' });
  await until(() => /\/dev\/(pts\/|ttys)\d+/.test(a.out) && a.out.includes("[]"), "terminal and clean environment");
  assert.ok(!a.out.includes("do-not-leak"));
  a.send({ t: "ping" });
  await until(() => a.msgs.some((m) => m.t === "pong"), "sign of life");
  a.send({ t: "resize", cols: 90, rows: 20 });
  a.send({ t: "in", d: "sleep 0.3; stty size\r" });
  await until(() => a.out.includes("20 90"), "resize");

  assert.deepEqual(await (await post(`/sessions/${id}/detach`)).json(), { ok: true });
  await until(() => a.msgs.some((m) => m.t === "detached"), "detached message");
  let [s] = await (await call("/sessions")).json();
  assert.equal(s.id, id);
  assert.equal(s.attached, false);
  assert.equal(s.cwd, home);

  const b = connect(id);
  await b.ready;
  await until(() => b.out.includes("started-42"), "screen after adopting");
  [s] = await (await call("/sessions")).json();
  assert.equal(s.attached, true);
  await post(`/sessions/${id}/kill`);
  assert.deepEqual(await (await call("/sessions")).json(), []);
});

test("scrolling reaches tmux completely and never the shell", async () => {
  const { id } = await (await post("/sessions")).json();
  const tmux = (...args) => execFileSync("tmux", ["-L", socket, ...args], { encoding: "utf8" }).trim();
  const mode = () => tmux("display", "-p", "-t", `${id}:`, "#{pane_in_mode} #{scroll_position}");
  const c = connect(id);
  await c.ready;
  c.send({ t: "in", d: "seq 1 200; echo end-$((1+1))\r" });
  await until(() => c.out.includes("end-2"), "output");
  c.send({ t: "in", d: "\x1b[5;3~".repeat(7) });
  await until(() => mode() === "1 21", "21 lines up");
  c.send({ t: "in", d: "\x1b[6;3~".repeat(12) });
  await until(() => mode().startsWith("0"), "back at the bottom");
  c.send({ t: "in", d: "echo cle''an\r" });
  await until(() => /^clean$/m.test(tmux("capture-pane", "-p", "-t", `${id}:`)), "shell got nothing else");
  await post(`/sessions/${id}/kill`);
});

test("limits the number of sessions", async () => {
  const ids = [];
  for (let i = 0; i < 2; i++) ids.push((await (await post("/sessions")).json()).id);
  const res = await post("/sessions");
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "too_many_sessions");
  for (const id of ids) await until(async () => (await (await post(`/sessions/${id}/kill`)).json()).ok, "kill");
});

test("uploads never overwrite and downloads are sandboxed", async () => {
  const up = (name, body) => call(`/upload?name=${encodeURIComponent(name)}`, { method: "POST", body });
  assert.equal((await (await up("mein bild.svg", "<svg/>")).json()).path, join(home, "exchange/mein_bild.svg"));
  assert.equal((await (await up("mein bild.svg", "two")).json()).path, join(home, "exchange/mein_bild-1.svg"));
  assert.equal((await (await up("../../.bashrc", "x")).json()).path, join(home, "exchange/bashrc"));
  assert.equal((await up("big", "x".repeat(1001))).status, 413);
  assert.ok(!readdirSync(join(home, "exchange")).includes("big"));

  const res = await call("/download?inline=1&path=mein_bild.svg");
  assert.equal(await res.text(), "<svg/>");
  assert.equal(res.headers.get("content-security-policy"), "sandbox");
  assert.match(res.headers.get("content-disposition"), /^inline/);
  const list = await (await call("/files?path=")).json();
  assert.equal(list.entries.length, 3);
});

test("nothing leads out of the exchange folder", async () => {
  const dir = join(home, "exchange");
  writeFileSync(join(home, "secret"), "s");
  symlinkSync(join(home, "secret"), join(dir, "link"));
  symlinkSync(home, join(dir, "dirlink"));
  execFileSync("mkfifo", [join(dir, "fifo")]);
  mkdirSync(join(dir, "sub"));
  for (const p of ["../secret", "/etc/passwd", "sub/../../secret", ".hidden", "a//b", "link", "dirlink/secret", "fifo", ""]) {
    const res = await call(`/download?path=${encodeURIComponent(p)}`);
    assert.equal(res.status, 400, p);
  }
  assert.equal((await call("/download?path=missing")).status, 404);
  assert.equal((await call("/files?path=dirlink")).status, 400);
  const names = (await (await call("/files?path=")).json()).entries.map((e) => e.name);
  assert.ok(!names.includes("link") && !names.includes("fifo") && names[0] === "sub");
});

test("a folder comes as a ZIP of what the dialog shows", async () => {
  const dir = join(home, "exchange/Größe 1");
  mkdirSync(join(dir, "de/empty"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<a>");
  writeFileSync(join(dir, "de/big"), "0123456789".repeat(300_000));
  writeFileSync(join(dir, ".env"), "secret");
  symlinkSync(home, join(dir, "way out"));
  symlinkSync(join(home, "secret"), join(dir, "de/link"));
  execFileSync("mkfifo", [join(dir, "fifo")]);
  const res = await call(`/download?inline=1&path=${encodeURIComponent("Größe 1")}`);
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.match(res.headers.get("content-disposition"), /^attachment; .*''Gr%C3%B6%C3%9Fe%201\.zip$/);
  const file = join(home, "got.zip");
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const look = "import json, sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({i.filename: i.file_size for i in z.infolist()}))";
  assert.deepEqual(JSON.parse(execFileSync("python3", ["-c", look, file], { encoding: "utf8" })), {
    "Größe 1/": 0, "Größe 1/de/": 0, "Größe 1/de/big": 3_000_000, "Größe 1/de/empty/": 0, "Größe 1/index.html": 3,
  });
});

test("follows the Claude Code transcript of a session", async () => {
  const { id } = await (await post("/sessions")).json();
  const sid = "11111111-2222-3333-4444-555555555555";
  const file = join(claudeDir, "projects/-tmp", `${sid}.jsonl`);
  mkdirSync(join(claudeDir, "sessions"), { recursive: true });
  mkdirSync(join(claudeDir, "projects/-tmp"), { recursive: true });
  const answer = (uuid, text) => JSON.stringify({ type: "assistant", uuid, message: { content: [{ type: "text", text }] } }) + "\n";
  writeFileSync(file, answer("u1", "```sh\nls\n```") + answer("u2", "no code"));
  writeFileSync(join(claudeDir, "sessions/1.json"), JSON.stringify({ pid: process.pid, sessionId: sid, tmux: `${id}:@1.%1`, startedAt: 1 }));
  const c = connect(id);
  await c.ready;
  const texts = () => c.msgs.filter((m) => m.t === "code").flatMap((m) => m.texts.map((t) => t.id));
  await until(() => texts().includes("u1:0"), "first block");
  appendFileSync(file, answer("u3", "~~~\nx\n~~~"));
  c.send({ t: "in", d: "\r" });
  await until(() => texts().includes("u3:0"), "added block");
  assert.deepEqual(texts(), ["u1:0", "u3:0"]);
  await post(`/sessions/${id}/kill`);
});

test("other programs can bring their transcript, and switching resets the blocks", async () => {
  const { id } = await (await post("/sessions")).json();
  const c = connect(id);
  await c.ready;
  await until(() => c.out.includes("$") || c.out.includes("#"), "prompt");
  writeFileSync(otherLog, "one\n");
  otherPid = Number(execFileSync("tmux", ["-L", socket, "display", "-p", "-t", `${id}:`, "#{pane_pid}"], { encoding: "utf8" }));
  const code = () => c.msgs.filter((m) => m.t === "code");
  c.send({ t: "in", d: "\r" });
  await until(() => code().some((m) => m.agent === "other" && m.texts[0]?.id === "one"), "block of the other program");
  otherPid = 0;
  c.send({ t: "in", d: "\r" });
  await until(() => code().at(-1).agent === null, "blocks are gone when it ends");
  assert.deepEqual(code().at(-1), { t: "code", agent: null, texts: [], reset: true });
  await post(`/sessions/${id}/kill`);
});

test("the menu can be configured and survives mistakes", async () => {
  const get = async () => (await call("/launchers")).json();
  assert.equal((await fetch(`${base}/api/term/launchers`)).status, 401);
  assert.deepEqual((await get()).map((l) => l.label), ["Claude Code", "Shell"]);
  menu = () => [{ label: "Codex", command: "codex", cwd: "~/code", extra: 1 }, { command: "x" }, null, { label: "Bad", command: 5 }];
  assert.deepEqual(await get(), [{ label: "Codex", command: "codex", cwd: "~/code" }]);
  menu = () => [];
  assert.deepEqual(await get(), []);
  for (const broken of [() => JSON.parse("{"), () => ({})]) {
    menu = broken;
    assert.deepEqual(await get(), DEFAULT_LAUNCHERS);
  }
});

test("opens shells in the given folder", async () => {
  mkdirSync(join(home, "my code"));
  for (const [cwd, want] of [["~/my code", join(home, "my code")], ["~", home], [undefined, home], ["/usr", "/usr"]]) {
    const { id } = await (await post("/sessions", { cwd })).json();
    const path = () => {
      try {
        return execFileSync("tmux", ["-L", socket, "display", "-p", "-t", `${id}:`, "#{session_path}"], { encoding: "utf8", stdio: "pipe" }).trim();
      } catch {
        return ""; // the tmux server is still starting
      }
    };
    await until(() => path() === want, `${cwd} -> ${want}`);
    await post(`/sessions/${id}/kill`);
  }
});

test("installs the tmux configuration", () => {
  const conf = readFileSync(join(home, ".cache/kisterminal/tmux.conf"), "utf8");
  assert.equal(conf, readFileSync(new URL("../config/tmux.conf", import.meta.url), "utf8"));
});

test("container host quotes commands and checks the user name", () => {
  const host = containerHost({ user: "me" });
  assert.equal(host.command(["echo", "it's"]).at(-1), "export LC_ALL=C.UTF-8; 'echo' 'it'\\''s'");
  assert.throws(() => containerHost({ user: "me; rm" }));
});
