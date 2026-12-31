/**
 * Claude Code. The transcript is ~/.claude/projects/<folder>/<session>.jsonl;
 * which session runs in which tmux is noted by Claude Code itself in
 * ~/.claude/sessions/<pid>.json ("tmux": "name:@window.%pane"). Both are internal
 * files and may change with any update; without them there are simply no buttons.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { hasFence, isAlive, type Agent, type CodeText } from "./index.js";

const UUID = /^[0-9a-f-]{36}$/i;

export interface ClaudeCodeOptions {
  /** Claude Code's folder as seen by this process, ~/.claude by default. */
  dir?: string;
}

export function claudeCode({ dir }: ClaudeCodeOptions = {}): Agent {
  const root = dir ?? (process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"));

  return {
    name: "claude",

    async running({ name }) {
      const sessions = join(root, "sessions");
      let best: { id: string; startedAt: number } | null = null;
      for (const f of await readdir(sessions).catch(() => [] as string[])) {
        if (!f.endsWith(".json")) continue;
        try {
          const s = JSON.parse(await readFile(join(sessions, f), "utf8"));
          if (typeof s.tmux !== "string" || !s.tmux.startsWith(`${name}:`)) continue;
          if (!UUID.test(s.sessionId)) continue;
          if (!isAlive(Number(s.pid))) continue; // the file outlives a crash
          const startedAt = Number(s.startedAt) || 0;
          if (!best || startedAt > best.startedAt) best = { id: s.sessionId, startedAt };
        } catch {
          /* being written right now, next time then */
        }
      }
      return best?.id ?? null;
    },

    async transcript(id) {
      const projects = join(root, "projects");
      let best: { path: string; mtime: number } | null = null;
      for (const d of await readdir(projects).catch(() => [] as string[])) {
        const path = join(projects, d, `${id}.jsonl`);
        const st = await stat(path).catch(() => null);
        if (st?.isFile() && (!best || st.mtimeMs > best.mtime)) best = { path, mtime: st.mtimeMs };
      }
      return best?.path ?? null;
    },

    parse(line): CodeText[] {
      if (!hasFence(line) || !line.includes('"assistant"')) return [];
      try {
        const d = JSON.parse(line.toString("utf8"));
        if (d.type !== "assistant" || d.isSidechain || !Array.isArray(d.message?.content)) return [];
        return d.message.content.flatMap((c: { type?: string; text?: unknown }, i: number) =>
          c.type === "text" && typeof c.text === "string" && hasFence(c.text) ? [{ id: `${d.uuid}:${i}`, text: c.text }] : []
        );
      } catch {
        return [];
      }
    },
  };
}
