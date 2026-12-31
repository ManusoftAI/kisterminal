import { execFile } from "node:child_process";

/**
 * Where the shells live. The server itself may run right on that machine or in
 * a container on it; everything else in this package only sees this interface.
 */
export interface Host {
  /** argv that runs `cmd` as the terminal's user (short-lived, no terminal). */
  command(cmd: string[]): string[];
  /** argv that runs a bash script line in a login shell on a real terminal. */
  terminal(script: string): string[];
}

export function shellQuote(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * Host commands need a UTF-8 locale: in the C locale tmux turns the tab in its
 * -F format into "_" and file names lose their umlauts.
 */
const LOCALE = "LC_ALL=C.UTF-8";

/** The server runs directly on the machine, as the user whose shells it opens. */
export function localHost(): Host {
  return {
    command: (cmd) => ["env", LOCALE, ...cmd],
    terminal: (script) => ["/bin/bash", "-lc", script],
  };
}

/**
 * The server runs as root in a container with `privileged: true` and `pid: host`
 * and opens the shells outside, on the systemd host.
 *
 * Why `machinectl shell` for terminals and not `nsenter … runuser -l`:
 *
 * - node-pty creates the PTY in the container's mount namespace. After
 *   `nsenter -m` /dev/pts/N cannot be resolved any more, so the shell has no
 *   controlling terminal: no /dev/tty (sudo, git and less fail) and no job
 *   control, Ctrl+C would hit the shell itself. machinectl lets systemd create
 *   the PTY on the host and forwards it, including signals and resizes.
 * - nsenter leaves the process in the container's cgroup, so a tmux *server*
 *   started that way dies with the container. machinectl puts it into a scope
 *   of its own.
 *
 * Plain commands never start a tmux server and may go through nsenter.
 */
export function containerHost({ user }: { user: string }): Host {
  if (!/^[A-Za-z_][A-Za-z0-9._-]*$/.test(user)) throw new Error(`Invalid user name: ${user}`);
  const nsenter = ["nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "--"];
  return {
    command: (cmd) => [
      ...nsenter, "runuser", "-l", user, "-c", `export ${LOCALE}; ${cmd.map(shellQuote).join(" ")}`,
    ],
    terminal: (script) => [
      ...nsenter, "machinectl", "--quiet", "shell", `${user}@.host`, "/bin/bash", "-lc", script,
    ],
  };
}

const KEEP = /^(HOME|USER|LOGNAME|SHELL|PATH|TZ|LANG|LC_\w+|XDG_\w+|TMUX_TMPDIR|DBUS_SESSION_BUS_ADDRESS|SSH_AUTH_SOCK)$/;

/**
 * Environment for everything started on the host. Only what a shell needs: the
 * server's own variables may hold its password, and an inherited TMUX would
 * send tmux to the wrong server.
 */
export function hostEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => KEEP.test(e[0]) && e[1] !== undefined)
  );
}

export interface RunResult {
  out: string;
  err: string;
  code: number;
}

/** Runs a host command to its end; never rejects. `input` goes to stdin. */
export function run(host: Host, cmd: string[], input = "", timeoutMs = 10_000): Promise<RunResult> {
  const [file, ...args] = host.command(cmd);
  return new Promise((resolve) => {
    const opts = { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, env: hostEnv() };
    const child = execFile(file, args, opts, (error, out, err) => {
      const code = (error as { code?: unknown } | null)?.code;
      resolve({ out, err: err || error?.message || "", code: error ? (typeof code === "number" ? code : 1) : 0 });
    });
    child.stdin?.on("error", () => {}); // EPIPE if the command never reads
    child.stdin?.end(input);
  });
}
