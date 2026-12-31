/** `kisterminal setup`: the questions, and what is found out without asking. */
import { spawnSync } from "node:child_process";
import { networkInterfaces } from "node:os";
import { createInterface } from "node:readline";
import { DEFAULT_LAUNCHERS } from "kisterminal-server";
import { configFile, readRaw, readSecret, writeConfig, writeSecret } from "./config.mjs";
import { MIN_LENGTH, newSecret, randomPassword } from "./login.mjs";

/** Coding agents that get an entry in the "New" menu if they are installed. */
const AGENTS = [
  { label: "Claude Code", command: "claude", icon: "sparkles" },
  { label: "Codex", command: "codex", icon: "bot" },
  { label: "Gemini CLI", command: "gemini", icon: "bot" },
  { label: "OpenCode", command: "opencode", icon: "code" },
];

/** Asks the user's own shell: ~/.bashrc or ~/.zshrc often extends the PATH. */
export function findPrograms(names, shell = process.env.SHELL || "/bin/bash") {
  const script = names.map((n) => `command -v ${n} >/dev/null 2>&1 && echo found:${n}`).join("; ");
  const { stdout = "" } = spawnSync(shell, ["-lic", script], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] });
  return names.filter((n) => new RegExp(`^found:${n}\\r?$`, "m").test(stdout ?? ""));
}

export function menuFor(found) {
  const shell = DEFAULT_LAUNCHERS.find((l) => !l.command);
  return [...AGENTS.filter((a) => found.includes(a.command)), shell];
}

/** Bridges of Docker and virtual machines are of no use to a phone. */
export function addresses({ listen, port }) {
  if (listen === "127.0.0.1" || listen === "localhost" || listen === "::1") return [`http://localhost:${port}`];
  if (listen !== "0.0.0.0" && listen !== "::") return [`http://${listen.includes(":") ? `[${listen}]` : listen}:${port}`];
  const ips = Object.entries(networkInterfaces())
    .filter(([name]) => !/^(docker|br-|veth|virbr|lxc|cni|podman)/.test(name))
    .flatMap(([, list]) => list.filter((a) => a.family === "IPv4" && !a.internal).map((a) => a.address));
  return [`http://localhost:${port}`, ...ips.map((ip) => `http://${ip}:${port}`)];
}

function ask(question, { hidden = false } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => s.includes(question) && process.stdout.write(question);
  return new Promise((resolve, reject) => {
    rl.on("SIGINT", () => {
      rl.close();
      reject(new Error("stopped, nothing changed"));
    });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

/** Returns the password if it was made up here, so that it can be shown once. */
export async function setPassword({ interactive }) {
  const given = process.env.KISTERMINAL_PASSWORD;
  let password = given;
  while (!password && interactive) {
    const first = await ask("Password (Enter = make one up): ", { hidden: true });
    if (!first) break;
    if (first.length < MIN_LENGTH) console.log(`At least ${MIN_LENGTH} characters, please.`);
    else if ((await ask("Once more: ", { hidden: true })) !== first) console.log("These two are different.");
    else password = first;
  }
  const madeUp = password ? null : randomPassword();
  writeSecret(await newSecret(password ?? madeUp));
  return madeUp;
}

/** `--listen`, `--port` and `--yes` answer the questions in advance. */
export async function setup({ listen, port, yes }) {
  const interactive = !yes && process.stdin.isTTY;
  const old = readRaw();
  const config = {};

  if (listen) config.listen = listen;
  else if (interactive) {
    console.log("\nWho may open the page?\n  1  every device in my network, with the password\n  2  only this computer");
    const now = old.listen === "127.0.0.1" ? "2" : "1";
    config.listen = ((await ask(`[${now}]: `)) || now) === "2" ? "127.0.0.1" : "0.0.0.0";
  } else if (!old.listen) config.listen = "127.0.0.1"; // nobody was asked, so stay on the safe side

  if (port) config.port = Number(port);
  if (!old.menu) config.menu = menuFor(findPrograms(AGENTS.map((a) => a.command)));

  let madeUp = null;
  if (!readSecret() || process.env.KISTERMINAL_PASSWORD) madeUp = await setPassword({ interactive });
  else if (interactive && /^y/i.test(await ask("Set a new password? [y/N]: "))) madeUp = await setPassword({ interactive });

  writeConfig(config);
  console.log(`\nSettings: ${configFile()}`);
  return madeUp;
}

