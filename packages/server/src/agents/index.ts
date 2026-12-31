/**
 * Programs whose answers get copy buttons on their code blocks.
 *
 * Read off the screen a command would often be incomplete, because long lines
 * are cut or wrapped. So the text comes from the transcript the program keeps
 * anyway, and the screen only tells where a block is. That takes two halves:
 *
 *   - here: which transcript belongs to a tmux session, and how to read it
 *   - kisterminal-client, src/agents: how the program draws code on the screen
 *
 * To add a program, write both halves (claude.ts is the example), use the same
 * `name` in both and list them in the two index.ts. The transcript has to be a
 * file with one entry per line that only grows.
 */
import { claudeCode } from "./claude.js";

export { claudeCode } from "./claude.js";

export interface CodeText {
  /** Unique within the transcript */
  id: string;
  /** The whole answer as Markdown; the client picks the code fences out of it. */
  text: string;
}

export interface TmuxSession {
  name: string;
  /**
   * Process ids of the shells in this session. For programs that do not note
   * their tmux session: look for them among the children in /proc.
   */
  panePids: () => Promise<number[]>;
}

export interface Agent {
  /** Tells the client which rules apply on the screen. */
  name: string;
  /**
   * Id of the transcript the program writes in this tmux session right now, null
   * if it is not running there. Called up to twice a second while there is output.
   */
  running: (session: TmuxSession) => Promise<string | null>;
  /** Path of that transcript, null as long as it does not exist. */
  transcript: (id: string) => Promise<string | null>;
  /**
   * Answers with a code fence in one line of the transcript. Transcripts get
   * large and hardly any line matters, so check the bytes before parsing.
   */
  parse: (line: Buffer) => CodeText[];
}

export const defaultAgents = (): Agent[] => [claudeCode()];

/** In a container this needs `pid: host`, otherwise every process looks dead. */
export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export const hasFence = (s: string | Buffer) => s.includes("```") || s.includes("~~~");
