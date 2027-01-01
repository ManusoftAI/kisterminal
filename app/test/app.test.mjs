// Needs tmux, bash and python3. Everything happens in a temporary home folder.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "kisterminal-"));
process.env.HOME = home;
for (const k of ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "KISTERMINAL_CONFIG", "KISTERMINAL_PASSWORD"]) delete process.env[k];
const { configFile, readConfig, readSecret, secretFile, writeConfig, writeSecret } = await import("../lib/config.mjs");
const { newSecret, randomPassword } = await import("../lib/login.mjs");
const { createApp } = await import("../lib/server.mjs");
const { launchdPlist, systemdUnit } = await import("../lib/service.mjs");
const { addresses, findPrograms, menuFor } = await import("../lib/setup.mjs");

const socket = `kisterminal-test-${process.pid}`;
let server, base;
before(async () => {
  writeSecret(await newSecret("right password"));
  server = createApp({ ...readConfig(), tmuxSocket: socket });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  spawnSync("tmux", ["-L", socket, "kill-server"], { stdio: "ignore" });
  server.closeAllConnections();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

const post = (path, body, headers = {}) =>
  fetch(base + path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } });
const cookieOf = (res) => res.headers.get("set-cookie")?.split(";")[0];
const sessions = async (cookie) => (await fetch(`${base}/api/term/sessions`, { headers: { cookie } })).status;

test("nothing without the password, everything with it", async () => {
  assert.equal(await sessions(""), 401);
  assert.equal((await post("/api/login", { password: "wrong password" })).status, 401);
  assert.equal((await post("/api/login", {})).status, 401);
  const res = await post("/api/login", { password: "right password" });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie"), /HttpOnly; SameSite=Lax$/);
  const cookie = cookieOf(res);
  assert.equal(await sessions(cookie), 200);
  const session = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
  assert.equal(session.loggedIn, true);
  assert.equal("host" in (await (await fetch(`${base}/api/session`)).json()), false);
});

test("a cookie cannot be made up, extended or used after a new password", async () => {
  const cookie = cookieOf(await post("/api/login", { password: "right password" }));
  const [name, value] = cookie.split("=");
  const [expires, mac] = value.split(".");
  assert.equal(await sessions(`${name}=${Number(expires) + 1}.${mac}`), 401);
  assert.equal(await sessions(`${name}=${expires}.${"A".repeat(43)}`), 401);
  assert.equal(await sessions(`${name}=`), 401);
  const old = readSecret();
  writeSecret(await newSecret("right password"));
  assert.equal(await sessions(cookie), 401);
  writeSecret(old);
  assert.equal(await sessions(cookie), 200);
});

test("guessing is stopped, also with many attempts at once", async () => {
  const other = createApp({ ...readConfig(), port: 1, tmuxSocket: socket });
  await new Promise((r) => other.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${other.address().port}/api/login`;
  const attempt = (password) =>
    fetch(url, { method: "POST", body: JSON.stringify({ password }), headers: { "Content-Type": "application/json" } }).then((r) => r.status);
  const burst = await Promise.all(Array.from({ length: 30 }, (_, i) => attempt(`guess ${i}`)));
  assert.ok(burst.filter((s) => s === 401).length <= 8, String(burst));
  for (let i = 0; i < 9; i++) await attempt("still guessing");
  assert.equal(await attempt("right password"), 429);
  other.closeAllConnections();
  other.close();
});

test("other pages cannot log in or use the terminal", async () => {
  const form = await fetch(`${base}/api/login`, { method: "POST", body: "password=right+password", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  assert.equal(form.status, 404);
  const cookie = cookieOf(await post("/api/login", { password: "right password" }));
  assert.equal((await post("/api/term/sessions", {}, { cookie, origin: "http://evil.example" })).status, 403);
  assert.match((await fetch(base)).headers.get("content-security-policy"), /frame-ancestors 'none'/);
});

test("serves the page and nothing else of the disk", async () => {
  assert.match(await (await fetch(base)).text(), /<div id="root">/);
  assert.equal((await fetch(`${base}/icon.svg`)).headers.get("content-type"), "image/svg+xml");
  for (const path of ["/../lib/config.mjs", "/%2e%2e/package.json", "/assets/../../../package.json", "//etc/passwd", "/.env", "/nothing.js"]) {
    const status = await new Promise((ok, no) => {
      request({ port: server.address().port, path }, (r) => (r.resume(), ok(r.statusCode))).on("error", no).end();
    });
    assert.equal(status, 404, path);
  }
});

test("the settings: only for the owner, checked, menu without a restart", async () => {
  assert.equal(statSync(secretFile()).mode & 0o777, 0o600);
  assert.ok(!readFileSync(secretFile(), "utf8").includes("right password"));
  const cookie = cookieOf(await post("/api/login", { password: "right password" }));
  const menu = async () => (await (await fetch(`${base}/api/term/launchers`, { headers: { cookie } })).json()).map((l) => l.label);
  assert.deepEqual(await menu(), ["Claude Code", "Shell"]);
  writeConfig({ menu: [{ label: "Only this" }] });
  assert.deepEqual(await menu(), ["Only this"]);
  writeFileSync(configFile(), "{ broken");
  assert.throws(readConfig, /config\.json is not valid JSON/);
  writeFileSync(configFile(), '{"minimizeTabs": "yes"}');
  assert.throws(readConfig, /minimizeTabs/);
  writeFileSync(configFile(), "{}");
  assert.equal(readConfig().minimizeTabs, false);
  writeFileSync(configFile(), '{"port": "80"}');
  assert.throws(readConfig, /"port" has to be a number/);
  writeFileSync(configFile(), "{}");
});

test("setup finds installed agents in the shell of the user", () => {
  const bin = join(home, "own bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "codex"), "#!/bin/sh\n");
  chmodSync(join(bin, "codex"), 0o755);
  writeFileSync(join(home, ".bashrc"), `echo hello from bashrc\nPATH="${bin}:$PATH"\n`);
  writeFileSync(join(home, ".bash_profile"), ". ~/.bashrc\n");
  const found = findPrograms(["codex", "surely-not-installed"], "/bin/bash");
  assert.deepEqual(found, ["codex"]);
  assert.deepEqual(menuFor(found).map((l) => l.label), ["Codex", "Shell"]);
  assert.deepEqual(addresses({ listen: "127.0.0.1", port: 5 }), ["http://localhost:5"]);
});

test("setup without questions, then the server from the command line", async () => {
  const cli = (...args) => spawnSync(process.execPath, [new URL("../cli.mjs", import.meta.url).pathname, ...args], {
    encoding: "utf8", env: { ...process.env, KISTERMINAL_CONFIG: join(home, "cli") },
  });
  assert.match(cli("start").stderr, /no password yet/);
  const out = cli("setup", "--yes", "--no-service", "--port", "54781").stdout;
  assert.match(out, /Password: {2}\w{4}-\w{4}-\w{4}/);
  assert.match(out, /http:\/\/localhost:54781/);
  assert.equal(JSON.parse(readFileSync(join(home, "cli/config.json"), "utf8")).listen, "127.0.0.1");
  assert.doesNotMatch(cli("setup", "--yes", "--no-service").stdout, /Password:/); // keeps the one there is
  assert.equal(cli("nonsense").status, 1);
  assert.equal(new Set(Array.from({ length: 50 }, randomPassword)).size, 50);
});

test("the autostart files survive strange paths and leave the shells alone", () => {
  const where = { node: "/opt/my node/bin/node", cli: '/home/a$b/100%/"x"/cli.mjs', env: { PATH: "/usr/bin:/a & b" } };
  const unit = systemdUnit(where);
  assert.match(unit, /^KillMode=process$/m);
  assert.ok(unit.includes('ExecStart="/opt/my node/bin/node" "/home/a$$b/100%%/\\"x\\"/cli.mjs" "start"'), unit);
  const plist = launchdPlist({ ...where, label: "x", log: "/tmp/log" });
  assert.match(plist, /<key>AbandonProcessGroup<\/key><true\/>/);
  assert.ok(plist.includes("/a &amp; b"));
  if (spawnSync("systemd-analyze", ["--version"]).status === 0) {
    const file = join(home, "test.service");
    writeFileSync(file, systemdUnit({ ...where, node: process.execPath }));
    execFileSync("systemd-analyze", ["--user", "verify", file], { stdio: "pipe" });
  }
});
