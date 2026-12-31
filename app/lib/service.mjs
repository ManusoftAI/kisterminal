/**
 * Autostart for the logged-in user, without sudo: systemd on Linux, launchd on a
 * Mac. Both have to be told to leave the tmux server alone when they stop this
 * program, it was started from here and would die with it otherwise.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const quiet = (cmd, ...args) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;

/** Keeps the PATH of the installer: tmux may come from Homebrew, claude from ~/.local/bin. */
function environment(node) {
  const path = [join(homedir(), ".local/bin"), ...(process.env.PATH ?? "").split(":"), "/usr/local/bin", "/usr/bin", "/bin"];
  const env = { PATH: [...new Set(path)].filter((p) => p.startsWith("/") && p !== dirname(node)).join(":") };
  if (process.env.SHELL) env.SHELL = process.env.SHELL;
  if (process.env.KISTERMINAL_CONFIG) env.KISTERMINAL_CONFIG = process.env.KISTERMINAL_CONFIG;
  return env;
}

export function systemdUnit({ node, cli, env }) {
  const q = (s) => '"' + s.replace(/["\\]/g, "\\$&").replace(/%/g, "%%") + '"';
  return `[Unit]
Description=kisterminal, a terminal in the browser
After=network-online.target

[Service]
ExecStart=${[node, cli, "start"].map((s) => q(s).replace(/\$/g, "$$$$")).join(" ")}
${Object.entries(env).map(([k, v]) => `Environment=${q(`${k}=${v}`)}`).join("\n")}
Restart=always
RestartSec=5
# The shells live on in tmux when this service stops, restarts or is updated ...
KillMode=process
# ... and one program in a shell that runs out of memory must not end all others
OOMPolicy=continue

[Install]
WantedBy=default.target
`;
}

export function launchdPlist({ label, node, cli, env, log }) {
  const x = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const str = (s) => `<string>${x(s)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key>${str(label)}
  <key>ProgramArguments</key><array>${[node, cli, "start"].map(str).join("")}</array>
  <key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${x(k)}</key>${str(v)}`).join("")}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <!-- The shells live on in tmux when this service stops -->
  <key>AbandonProcessGroup</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key>${str(log)}
  <key>StandardErrorPath</key>${str(log)}
</dict></plist>
`;
}

function systemd(name) {
  const file = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd/user", `${name}.service`);
  const ctl = (...args) => execFileSync("systemctl", ["--user", ...args], { stdio: ["ignore", "ignore", "inherit"] });
  return {
    file,
    available: () => quiet("systemctl", "--user", "show-environment"),
    install(node, cli) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, systemdUnit({ node, cli, env: environment(node) }));
      ctl("daemon-reload");
      ctl("enable", "-q", name);
      ctl("restart", name);
      return quiet("loginctl", "enable-linger")
        ? null
        : "It only runs while you are logged in. To change that:  sudo loginctl enable-linger $USER";
    },
    restart: () => ctl("restart", name),
    stop: () => ctl("stop", name),
    uninstall() {
      quiet("systemctl", "--user", "disable", "--now", name);
      rmSync(file, { force: true });
      quiet("systemctl", "--user", "daemon-reload");
    },
    running: () => quiet("systemctl", "--user", "is-active", name),
    logs: ["journalctl", "--user", "-u", name, "-n", "50", "-f"],
  };
}

function launchd(name) {
  const label = `io.github.manusoftai.${name}`;
  const file = join(homedir(), "Library/LaunchAgents", `${label}.plist`);
  const log = join(homedir(), "Library/Logs", `${name}.log`);
  const domain = `gui/${process.getuid()}`;
  // bootout returns before the service is gone, and bootstrap fails until then
  const stop = () => {
    quiet("launchctl", "bootout", `${domain}/${label}`);
    for (let i = 0; i < 20 && quiet("launchctl", "print", `${domain}/${label}`); i++) spawnSync("sleep", ["0.5"]);
  };
  const start = () => execFileSync("launchctl", ["bootstrap", domain, file], { stdio: "inherit" });
  return {
    file,
    available: () => true,
    install(node, cli) {
      mkdirSync(dirname(file), { recursive: true });
      mkdirSync(dirname(log), { recursive: true });
      stop();
      writeFileSync(file, launchdPlist({ label, node, cli, env: environment(node), log }));
      start();
      return null;
    },
    restart() {
      stop();
      start();
    },
    stop,
    uninstall() {
      stop();
      rmSync(file, { force: true });
    },
    running: () => quiet("launchctl", "print", `${domain}/${label}`),
    logs: ["tail", "-n", "50", "-F", log],
  };
}

export function autostart() {
  const name = process.env.KISTERMINAL_SERVICE || "kisterminal";
  const service = process.platform === "darwin" ? launchd(name) : systemd(name);
  return { ...service, installed: () => existsSync(service.file) };
}
