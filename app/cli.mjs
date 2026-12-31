#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { configFile, folder, readConfig, readSecret } from "./lib/config.mjs";
import { autostart } from "./lib/service.mjs";
import { addresses, setPassword, setup } from "./lib/setup.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const HELP = `kisterminal <command>

  setup       ask the questions, start the server together with the computer
                --yes  no questions: only this computer, a made-up password
                --listen 0.0.0.0  --port 5478  --no-service
                KISTERMINAL_PASSWORD=...  sets the password without asking
  status      is everything there, does it run, where to open it
  password    set a new password, logs everybody out
  restart     restart the server, the shells keep running
  logs        what the server is doing, Ctrl+C ends it
  update      get the newest version and restart
  start       run the server right here, without autostart
  stop        stop it until the next login
  uninstall   take it out of the autostart
  version

Settings: ${configFile()}
`;

const service = autostart();
const version = () => JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8")).version;
const say = (...lines) => console.log(lines.join("\n"));

/** Is it our server that answers on this port? */
async function answers({ listen, port }) {
  const host = listen === "0.0.0.0" || listen === "::" ? "127.0.0.1" : listen;
  try {
    const res = await fetch(`http://${host.includes(":") ? `[${host}]` : host}:${port}/api/session`, { signal: AbortSignal.timeout(2000) });
    return "loggedIn" in (await res.json());
  } catch {
    return false;
  }
}

async function waitUntilUp(config) {
  for (let i = 0; i < 40; i++) {
    if (await answers(config)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function start() {
  const config = readConfig();
  if (!readSecret()) throw new Error("There is no password yet. Run:  kisterminal setup");
  const { createApp } = await import("./lib/server.mjs");
  const server = createApp(config);
  server.on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${config.port} is taken. Another one: "port" in ${configFile()}` : e.message);
    process.exit(1);
  });
  server.listen(config.port, config.listen, () => say(`kisterminal ${version()}`, ...addresses(config)));
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(0)); // the shells are in tmux
}

async function runSetup(options) {
  const madeUp = await setup(options);
  const config = readConfig();
  if (options["no-service"] || !service.available()) {
    say("", options["no-service"] ? "Start it with:  kisterminal start" : "No systemd for your user here, so there is no autostart. Start it with:  kisterminal start");
  } else {
    const hint = service.install(process.execPath, join(import.meta.dirname, "cli.mjs"));
    if (!(await waitUntilUp(config))) throw new Error("The server does not start. Look at:  kisterminal logs");
    say("", "It is running, and it starts together with the computer.", ...(hint ? [hint] : []));
  }
  say("", "Open:", ...addresses(config).map((a) => `  ${a}`));
  if (madeUp) say("", `Password:  ${madeUp}`, "It is only shown this once. Another one:  kisterminal password");
}

async function status() {
  let ok = true;
  const line = (good, text, help) => {
    ok &&= good;
    say(`${good ? "ok   " : "FAIL "} ${text}${good || !help ? "" : `\n      ${help}`}`);
  };
  const tool = (cmd, arg) => spawnSync(cmd, [arg], { encoding: "utf8" }).stdout?.trim().split("\n")[0];
  line(true, `kisterminal ${version()}, Node ${process.version}`);
  const tmux = tool("tmux", "-V");
  line(!!tmux && !/ (?:[012]\.|3\.[01])/.test(tmux), tmux || "tmux", "tmux 3.2 or newer is needed");
  line(!!tool("python3", "--version"), tool("python3", "--version") || "python3", "needed for uploads and downloads");
  let config;
  try {
    config = readConfig();
    line(true, configFile());
  } catch (e) {
    line(false, e.message);
  }
  line(!!readSecret(), "password", "kisterminal setup");
  if (service.installed()) line(service.running(), "autostart", "kisterminal logs");
  else say("-     no autostart");
  if (config) {
    const up = await answers(config);
    line(up, up ? "the server answers" : `nothing answers on port ${config.port}`, "kisterminal logs");
    if (up) say(...addresses(config).map((a) => `      ${a}`));
  }
  process.exitCode = ok ? 0 : 1;
}

const need = () => {
  if (!service.installed()) throw new Error("There is no autostart. Run:  kisterminal setup");
};

const COMMANDS = {
  start,
  setup: runSetup,
  status,
  async password() {
    const madeUp = await setPassword({ interactive: process.stdin.isTTY });
    if (service.installed()) service.restart(); // also ends the connections that are open
    say(madeUp ? `New password:  ${madeUp}` : "The new password counts from now on.");
  },
  async restart() {
    need();
    const config = readConfig(); // complain here and not in the log
    service.restart();
    if (!(await waitUntilUp(config))) throw new Error("The server does not start. Look at:  kisterminal logs");
    say("Restarted.");
  },
  stop() {
    need();
    service.stop();
  },
  logs() {
    need();
    spawnSync(service.logs[0], service.logs.slice(1), { stdio: "inherit" });
  },
  update() {
    const run = (cmd, ...args) => {
      if (spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" }).status !== 0) throw new Error("The update did not work, the old version keeps running.");
    };
    run("git", "pull", "--ff-only");
    run("bash", "install.sh", "--update");
  },
  uninstall() {
    const { tmuxSocket: socket } = readConfig();
    service.uninstall();
    const link = join(homedir(), ".local/bin/kisterminal");
    if (existsSync(link)) rmSync(link);
    say(
      "Stopped and taken out of the autostart. Still there:",
      `  the program   ${ROOT}`,
      `  the settings  ${folder()}`,
      `  shells that are open, end them with:  tmux ${socket ? `-L ${socket} ` : ""}kill-server`,
    );
  },
  version: () => say(version()),
};

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      yes: { type: "boolean" }, listen: { type: "string" }, port: { type: "string" },
      "no-service": { type: "boolean" }, help: { type: "boolean", short: "h" }, version: { type: "boolean" },
    },
  });
  const command = values.version ? "version" : positionals[0];
  if (values.help || !Object.hasOwn(COMMANDS, command ?? "")) {
    say(HELP);
    process.exitCode = values.help || !command ? 0 : 1;
  } else await COMMANDS[command](values);
} catch (e) {
  console.error(`\n${e.message}`);
  process.exitCode = 1;
}
