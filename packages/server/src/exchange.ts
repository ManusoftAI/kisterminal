import { spawn, type ChildProcess } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isErrorCode, TermError } from "./errors.js";
import { hostEnv, type Host } from "./host.js";

/**
 * The exchange folder between browser and host, `~/exchange` by default. Uploads
 * and downloads work there and nowhere else on the machine.
 *
 * Two layers keep requests inside:
 *
 * 1. Here in Node: `cleanRel` only lets relative paths of ordinary names pass.
 *    No `..`, no `.`, no dot files, no empty parts, no leading `/`, no control
 *    characters.
 * 2. On the host (EXCHANGE_PY): the script opens the folder and walks on from
 *    there with `openat(…, O_NOFOLLOW)`, part by part. A symlink anywhere in the
 *    path fails instead of leading out. Reading and writing use the very file
 *    descriptor that was checked, so nothing can be swapped in between.
 *
 * Everything runs as the terminal's user, never as root, so uploaded files
 * belong to that user and a container needs no writable home.
 */
const MAX_DEPTH = 16;
const MAX_ENTRIES = 1000;

/** A single name inside the exchange folder. */
export function validName(seg: string): boolean {
  return (
    seg.length > 0 &&
    !seg.startsWith(".") &&
    !seg.includes("/") &&
    !/[\u0000-\u001f\u007f]/.test(seg) &&
    Buffer.byteLength(seg) <= 255
  );
}

/** Relative path below the exchange folder; "" is the folder itself. */
export function cleanRel(raw: unknown): string {
  if (typeof raw !== "string") throw new TermError("bad_path");
  if (raw === "") return "";
  const parts = raw.split("/");
  if (parts.length > MAX_DEPTH || !parts.every(validName)) throw new TermError("bad_path");
  return raw;
}

/**
 * The path ends up in a shell or Claude Code input line, where spaces and
 * special characters would break it. Letters (umlauts too), digits and `._-+`
 * stay, everything else becomes `_`.
 */
export function safeName(raw: string): { base: string; ext: string } {
  let name = raw.split(/[\\/]/).pop() ?? "";
  name = name.normalize("NFC").replace(/[^\p{L}\p{N}._+-]+/gu, "_").replace(/^[._]+/, "");
  if (!name) name = "file";
  const dot = name.lastIndexOf(".");
  let base = dot > 0 ? name.slice(0, dot) : name;
  let ext = dot > 0 ? name.slice(dot) : "";
  if (ext.length > 12) {
    base = name;
    ext = "";
  }
  return { base: base.slice(0, 100), ext };
}

/**
 * Host side, `<folder> <command> …`. Errors: exit code 3 and an ErrorCode (or a
 * plain message) on stderr.
 *
 *   list <rel>          → JSON: folder content or {"kind":"file"}
 *   read <rel>          → a line with the size, then exactly that many bytes
 *   write <base> <ext>  → creates base+ext (or base-1+ext …), prints the
 *                         absolute path and writes stdin into it
 *   rm <name>           → removes one file directly in the folder
 */
const EXCHANGE_PY = String.raw`
import errno, json, os, stat, sys

def fail(msg):
    sys.stderr.write(msg + "\n")
    sys.exit(3)

def valid(seg):
    return (seg and not seg.startswith(".") and "/" not in seg
            and not any(ord(c) < 32 or ord(c) == 127 for c in seg)
            and len(os.fsencode(seg)) <= 255)

def parts(rel):
    if rel == "":
        return []
    p = rel.split("/")
    if len(p) > ${MAX_DEPTH} or not all(valid(s) for s in p):
        fail("bad_path")
    return p

if not valid(sys.argv[1]):
    fail("bad_path")
BASE = os.path.join(os.path.expanduser("~"), sys.argv[1])
NF = os.O_NOFOLLOW | os.O_CLOEXEC

def root():
    try:
        os.mkdir(BASE, 0o755)
    except FileExistsError:
        pass
    try:
        return os.open(BASE, os.O_RDONLY | os.O_DIRECTORY | NF)
    except OSError:
        fail("not_a_folder")

def oserr(e):
    fail({errno.ENOENT: "not_found", errno.ELOOP: "symlink",
          errno.ENOTDIR: "not_a_folder", errno.EACCES: "forbidden"}.get(e.errno, str(e)))

def walk(p):
    """Open part by part, starting at the folder, without following symlinks.
    O_NONBLOCK so that a FIFO cannot block the open."""
    fd = root()
    for i, seg in enumerate(p):
        last = i == len(p) - 1
        flags = (os.O_RDONLY | os.O_NONBLOCK) if last else (os.O_RDONLY | os.O_DIRECTORY)
        try:
            nfd = os.open(seg, flags | NF, dir_fd=fd)
        except OSError as e:
            oserr(e)
        os.close(fd)
        fd = nfd
    return fd

cmd = sys.argv[2]
if cmd == "list":
    fd = walk(parts(sys.argv[3]))
    st = os.fstat(fd)
    if stat.S_ISREG(st.st_mode):
        print(json.dumps({"kind": "file"}))
        sys.exit(0)
    if not stat.S_ISDIR(st.st_mode):
        fail("not_a_file")
    out = []
    with os.scandir(fd) as it:
        for e in it:
            if not valid(e.name) or e.is_symlink():
                continue
            if e.is_dir(follow_symlinks=False):
                d = True
            elif e.is_file(follow_symlinks=False):
                d = False
            else:
                continue
            s = e.stat(follow_symlinks=False)
            out.append({"name": e.name, "dir": d, "size": s.st_size, "mtime": int(s.st_mtime * 1000)})
    print(json.dumps({"kind": "dir", "entries": out}))
elif cmd == "read":
    p = parts(sys.argv[3])
    if not p:
        fail("is_a_folder")
    fd = walk(p)
    st = os.fstat(fd)
    if stat.S_ISDIR(st.st_mode):
        fail("is_a_folder")
    if not stat.S_ISREG(st.st_mode):
        fail("not_a_file")
    os.set_blocking(fd, True)
    out = sys.stdout.buffer
    out.write(b"%d\n" % st.st_size)
    left = st.st_size
    while left > 0:
        chunk = os.read(fd, min(left, 1 << 20))
        if not chunk:
            break
        out.write(chunk)
        left -= len(chunk)
    out.flush()
elif cmd == "write":
    base, ext = sys.argv[3], sys.argv[4]
    if not valid(base + ext):
        fail("bad_name")
    d = root()
    i = 0
    while True:
        name = base + ext if i == 0 else "%s-%d%s" % (base, i, ext)
        try:
            fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | NF, 0o644, dir_fd=d)
            break
        except FileExistsError:
            i += 1
        except OSError as e:
            oserr(e)
    sys.stdout.write(os.path.join(BASE, name) + "\n")
    sys.stdout.flush()
    src = sys.stdin.buffer
    try:
        while True:
            chunk = src.read1(1 << 20)
            if not chunk:
                break
            while chunk:
                chunk = chunk[os.write(fd, chunk):]
        os.close(fd)
    except OSError as e:
        oserr(e)
elif cmd == "rm":
    name = sys.argv[3]
    if not valid(name):
        fail("bad_name")
    try:
        os.unlink(name, dir_fd=root())
    except OSError as e:
        oserr(e)
else:
    fail("unknown command")
`;

/** Last stderr line of the host script → error for the browser. */
function hostError(err: string): TermError {
  const msg = err.trim().split("\n").pop() ?? "";
  return isErrorCode(msg) ? new TermError(msg) : new TermError("failed", msg);
}

export interface FileEntry {
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
}

export type Listing =
  | { kind: "dir"; path: string; entries: FileEntry[]; truncated: boolean }
  | { kind: "file"; path: string };

const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  svg: "image/svg+xml", heic: "image/heic", pdf: "application/pdf", txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8", log: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8",
  json: "application/json", html: "text/html; charset=utf-8", mp3: "audio/mpeg", flac: "audio/flac",
  m4a: "audio/mp4", mp4: "video/mp4", zip: "application/zip",
};

export interface ExchangeOptions {
  /** Name of the folder directly in the user's home. */
  dir: string;
  maxUploadBytes: number;
}

export class Exchange {
  constructor(private host: Host, private opts: ExchangeOptions) {
    if (!validName(opts.dir)) throw new Error(`Invalid exchange folder: ${opts.dir}`);
  }

  private spawn(...args: string[]): ChildProcess {
    const [file, ...rest] = this.host.command(["python3", "-I", "-c", EXCHANGE_PY, this.opts.dir, ...args]);
    return spawn(file, rest, { stdio: "pipe", env: hostEnv() });
  }

  async list(raw: unknown): Promise<Listing> {
    const rel = cleanRel(raw);
    const out = await new Promise<string>((resolve, reject) => {
      const child = this.spawn("list", rel);
      let out = "";
      let err = "";
      child.stdin!.on("error", () => {}).end();
      child.stdout!.setEncoding("utf8").on("data", (d) => (out += d));
      child.stderr!.setEncoding("utf8").on("data", (d) => (err += d));
      child.on("error", (e) => reject(hostError(e.message)));
      child.on("close", (code) => (code === 0 ? resolve(out) : reject(hostError(err))));
    });
    const body = JSON.parse(out) as { kind: "file" } | { kind: "dir"; entries: FileEntry[] };
    if (body.kind === "file") return { kind: "file", path: rel };

    // Folders first (by name), then files with the newest on top: what was just
    // created is what one is looking for.
    const entries = body.entries.sort((a, b) =>
      a.dir !== b.dir ? (a.dir ? -1 : 1) : a.dir ? a.name.localeCompare(b.name) : b.mtime - a.mtime
    );
    return { kind: "dir", path: rel, entries: entries.slice(0, MAX_ENTRIES), truncated: entries.length > MAX_ENTRIES };
  }

  /**
   * Stores the raw request body and returns the absolute path. The body is
   * piped through, nothing piles up in memory. An existing file is never
   * overwritten, the new one becomes `name-1.ext`, `name-2.ext` …
   */
  save(req: IncomingMessage, rawName: string): Promise<string> {
    const max = this.opts.maxUploadBytes;
    if (Number(req.headers["content-length"] || 0) > max) {
      req.resume();
      return Promise.reject(new TermError("too_large"));
    }
    const { base, ext } = safeName(rawName);
    const child = this.spawn("write", base, ext);
    const stdin = child.stdin!;

    return new Promise((resolve, reject) => {
      let out = "";
      let err = "";
      let bytes = 0;
      let failure: TermError | null = null;
      child.stdout!.setEncoding("utf8").on("data", (d) => (out += d));
      child.stderr!.setEncoding("utf8").on("data", (d) => (err += d));

      // Aborted or too large: close stdin so the script ends, then remove the half file
      const abort = (e: TermError) => {
        if (failure) return;
        failure = e;
        req.unpipe(stdin);
        req.resume();
        stdin.end();
      };
      req.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > max) abort(new TermError("too_large"));
      });
      req.on("aborted", () => abort(new TermError("aborted")));
      stdin.on("error", () => {}); // EPIPE if the script dies first
      req.pipe(stdin);

      child.on("error", (e) => reject(hostError(e.message)));
      child.on("close", (code) => {
        const path = out.split("\n")[0].trim();
        if (!failure && code === 0) return resolve(path);
        if (path) {
          const rm = this.spawn("rm", path.split("/").pop()!);
          rm.on("error", () => {});
          rm.stdin!.on("error", () => {}).end();
        }
        req.unpipe(stdin);
        req.resume();
        reject(failure ?? hostError(err));
      });
    });
  }

  /**
   * Streams a file. `inline` shows it in the browser (from there iOS can save an
   * image to Photos), otherwise it is a download.
   *
   * The script sends the size first, so errors arrive before any header is out.
   * `CSP: sandbox` applies to every answer: an HTML or SVG file would otherwise
   * run its scripts in the origin of the terminal, login cookie included.
   */
  send(res: ServerResponse, raw: unknown, inline: boolean): Promise<void> {
    const rel = cleanRel(raw);
    if (!rel) return Promise.reject(new TermError("is_a_folder"));
    const name = rel.split("/").pop()!;
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
    const type = (Object.hasOwn(TYPES, ext) && TYPES[ext]) || "application/octet-stream";
    const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");

    const child = this.spawn("read", rel);
    child.stdin!.on("error", () => {}).end();
    // Stop reading when the download is cancelled. res and not req: for a GET,
    // req reports "close" as soon as its empty body has been read.
    res.on("close", () => {
      if (child.exitCode === null) child.kill();
    });

    return new Promise((resolve, reject) => {
      let err = "";
      let head: Buffer = Buffer.alloc(0);
      let started = false;
      const stdout = child.stdout!;
      child.stderr!.setEncoding("utf8").on("data", (d) => (err += d));

      const onData = (chunk: Buffer) => {
        head = Buffer.concat([head, chunk]);
        const nl = head.indexOf(10);
        if (nl < 0) {
          if (head.length > 32) child.kill(); // no size line, something is broken
          return;
        }
        started = true;
        stdout.off("data", onData);
        res.writeHead(200, {
          "Content-Type": type,
          "Content-Length": head.subarray(0, nl).toString(),
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox",
        });
        res.write(head.subarray(nl + 1));
        stdout.pipe(res);
        resolve();
      };
      stdout.on("data", onData);
      child.on("error", (e) => reject(hostError(e.message)));
      child.on("close", () => {
        if (!started) reject(hostError(err));
      });
    });
  }
}
