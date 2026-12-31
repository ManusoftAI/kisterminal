/** Follows transcripts for the copy buttons in the terminal, see agents/index.ts. */
import { open, stat } from "node:fs/promises";
import type { Agent, CodeText, TmuxSession } from "./agents/index.js";

const CHUNK = 1024 * 1024;
/** Skip the very old part of huge transcripts, nobody scrolls back that far. */
const MAX_READ = 64 * 1024 * 1024;
const MAX_TEXTS = 400;
const MAX_CHARS = 2 * 1024 * 1024;

/** What the browser gets. reset = the previous texts no longer apply (e.g. after /clear) */
export interface CodeUpdate {
  /** Name of the agent, null while none is running */
  agent: string | null;
  texts: CodeText[];
  reset: boolean;
}

/**
 * Follows the transcript of one tmux session. Call `poke()` after every output;
 * reading is throttled and only covers what was added since the last time.
 */
export class TranscriptFeed {
  private texts: CodeText[] = [];
  private agent: Agent | null = null;
  private id: string | null = null;
  private path: string | null = null;
  private offset = 0;
  private busy = false;
  private soon: NodeJS.Timeout | null = null;
  private late: NodeJS.Timeout | null = null;
  private stopped: boolean;

  constructor(
    /** An empty list switches the feature off */
    private agents: Agent[],
    private session: TmuxSession,
    private emit: (update: CodeUpdate) => void
  ) {
    this.stopped = !agents.length;
  }

  /** Everything at once, for a browser that has just connected. */
  snapshot(): CodeUpdate {
    return { agent: this.agent?.name ?? null, texts: this.texts, reset: true };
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

  private reset(agent: Agent | null, id: string | null) {
    this.agent = agent;
    this.id = id;
    this.path = null;
    this.offset = 0;
    if (this.texts.length) {
      this.texts = [];
      this.emit(this.snapshot());
    }
  }

  /** If several run in one session, the first one in the list wins. */
  private async findRunning(): Promise<[Agent, string] | [null, null]> {
    for (const agent of this.agents) {
      const id = await agent.running(this.session);
      if (id) return [agent, id];
    }
    return [null, null];
  }

  private async check() {
    if (this.busy) return;
    this.busy = true;
    try {
      const [agent, id] = await this.findRunning();
      if (agent !== this.agent || id !== this.id) this.reset(agent, id);
      if (!agent) return;
      this.path ??= await agent.transcript(id);
      if (!this.path) return;
      await this.readNew(agent, this.path);
    } catch (e) {
      console.warn(`[kisterminal] transcript of ${this.session.name}: ${(e as Error).message}`);
      this.path = null;
    } finally {
      this.busy = false;
    }
  }

  private async readNew(agent: Agent, path: string) {
    const { size } = await stat(path);
    if (size < this.offset) {
      this.reset(agent, this.id);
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
          fresh.push(...agent.parse(data.subarray(from, nl)));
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
    this.emit({ agent: agent.name, texts: fresh.slice(-MAX_TEXTS), reset: false });
  }
}
