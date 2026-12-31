/**
 * Code blocks from Claude Code, for the copy buttons in the terminal.
 *
 * Read off the screen a command would often be incomplete: Claude Code cuts long
 * lines with "…" and scrolls them sideways. The real text is in the transcript
 * (~/.claude/projects/<folder>/<session>.jsonl). Which session runs in which
 * tmux is noted by Claude Code itself in ~/.claude/sessions/<pid>.json
 * ("tmux": "name:@window.%pane"). Both are internal files of Claude Code and may
 * change with any update; without them there are simply no buttons.
 *
 * The server only sends the answers that contain a code fence. Parsing them and
 * finding them on the screen is up to the client (codeBlocks.ts).
 */
import { open, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

const CHUNK = 1024 * 1024;
/** Skip the very old part of huge transcripts, nobody scrolls back that far. */
const MAX_READ = 64 * 1024 * 1024;
const MAX_TEXTS = 400;
const MAX_CHARS = 2 * 1024 * 1024;

export interface CodeText {
  id: string;
  text: string;
}

const UUID = /^[0-9a-f-]{36}$/i;

/** In a container this needs `pid: host`, otherwise every process looks dead. */
function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Session id of the Claude Code that currently runs in this tmux session. */
async function claudeSessionId(claudeDir: string, tmuxName: string): Promise<string | null> {
  const dir = join(claudeDir, "sessions");
  let best: { id: string; startedAt: number } | null = null;
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (!f.endsWith(".json")) continue;
    try {
      const s = JSON.parse(await readFile(join(dir, f), "utf8"));
      if (typeof s.tmux !== "string" || !s.tmux.startsWith(`${tmuxName}:`)) continue;
      if (!UUID.test(s.sessionId)) continue;
      if (!isAlive(Number(s.pid))) continue; // the file outlives a crash
      const startedAt = Number(s.startedAt) || 0;
      if (!best || startedAt > best.startedAt) best = { id: s.sessionId, startedAt };
    } catch {
      /* being written right now, next time then */
    }
  }
  return best?.id ?? null;
}

async function transcriptPath(claudeDir: string, id: string): Promise<string | null> {
  const root = join(claudeDir, "projects");
  let best: { path: string; mtime: number } | null = null;
  for (const d of await readdir(root).catch(() => [] as string[])) {
    const path = join(root, d, `${id}.jsonl`);
    const st = await stat(path).catch(() => null);
    if (st?.isFile() && (!best || st.mtimeMs > best.mtime)) best = { path, mtime: st.mtimeMs };
  }
  return best?.path ?? null;
}

function textsOf(line: Buffer): CodeText[] {
  // Cheap checks first: transcripts grow to 50 MB and hardly any line is an answer with code
  if (!line.includes("```") && !line.includes("~~~")) return [];
  if (!line.includes('"assistant"')) return [];
  try {
    const d = JSON.parse(line.toString("utf8"));
    if (d.type !== "assistant" || d.isSidechain || !Array.isArray(d.message?.content)) return [];
    return d.message.content.flatMap((c: { type?: string; text?: unknown }, i: number) =>
      c.type === "text" && typeof c.text === "string" && /```|~~~/.test(c.text)
        ? [{ id: `${d.uuid}:${i}`, text: c.text }]
        : []
    );
  } catch {
    return [];
  }
}

/**
 * Follows the transcript of one tmux session. Call `poke()` after every output;
 * reading is throttled and only covers what was added since the last time.
 */
export class TranscriptFeed {
  /** Everything known so far, for browsers that join later. */
  texts: CodeText[] = [];
  private sessionId: string | null = null;
  private path: string | null = null;
  private offset = 0;
  private busy = false;
  private soon: NodeJS.Timeout | null = null;
  private late: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    /** null switches the feature off */
    private claudeDir: string | null,
    private tmuxName: string,
    /** reset = the previous texts no longer apply (e.g. after /clear) */
    private emit: (texts: CodeText[], reset: boolean) => void
  ) {
    this.stopped = claudeDir === null;
  }

  poke() {
    if (this.stopped) return;
    this.soon ??= setTimeout(() => {
      this.soon = null;
      void this.check();
    }, 400);
    // The transcript may be written a moment after the last output
    if (this.late) clearTimeout(this.late);
    this.late = setTimeout(() => {
      this.late = null;
      void this.check();
    }, 2000);
  }

  stop() {
    this.stopped = true;
    if (this.soon) clearTimeout(this.soon);
    if (this.late) clearTimeout(this.late);
  }

  private reset(sessionId: string | null) {
    this.sessionId = sessionId;
    this.path = null;
    this.offset = 0;
    if (this.texts.length) {
      this.texts = [];
      this.emit([], true);
    }
  }

  private async check() {
    if (this.busy || this.claudeDir === null) return;
    this.busy = true;
    try {
      const id = await claudeSessionId(this.claudeDir, this.tmuxName);
      if (id !== this.sessionId) this.reset(id);
      if (!id) return;
      this.path ??= await transcriptPath(this.claudeDir, id);
      if (!this.path) return;
      await this.readNew(this.path);
    } catch (e) {
      console.warn(`[webterm] transcript of ${this.tmuxName}: ${(e as Error).message}`);
      this.path = null;
    } finally {
      this.busy = false;
    }
  }

  private async readNew(path: string) {
    const { size } = await stat(path);
    if (size < this.offset) {
      this.reset(this.sessionId);
      this.path = path;
    }
    if (size === this.offset) return;
    if (size - this.offset > MAX_READ) this.offset = size - MAX_READ;

    const fresh: CodeText[] = [];
    const fh = await open(path, "r");
    try {
      let rest: Buffer = Buffer.alloc(0);
      let pos = this.offset;
      while (pos < size && !this.stopped) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - pos));
        const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        const data = Buffer.concat([rest, buf.subarray(0, bytesRead)]);
        let from = 0;
        for (let nl; (nl = data.indexOf(10, from)) >= 0; from = nl + 1) {
          fresh.push(...textsOf(data.subarray(from, nl)));
        }
        rest = data.subarray(from);
      }
      // Read a half-written last line from its start next time
      this.offset = pos - rest.length;
    } finally {
      await fh.close();
    }
    if (!fresh.length || this.stopped) return;

    this.texts.push(...fresh);
    let chars = 0;
    let keep = this.texts.length;
    while (keep > 0 && this.texts.length - keep < MAX_TEXTS) {
      chars += this.texts[keep - 1].text.length;
      if (chars > MAX_CHARS) break;
      keep--;
    }
    this.texts = this.texts.slice(keep);
    this.emit(fresh.slice(-MAX_TEXTS), false);
  }
}
