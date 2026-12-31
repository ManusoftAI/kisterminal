/**
 * A shell that is only played. It keeps whole lines and draws the screen anew
 * after every change, that way resizing and scrolling need no terminal emulator.
 * No DOM in here, so it can be tested.
 */
import type { Texts } from "./texts.ts";

const PROMPT = "\x1b[1;38;5;208manna@shed\x1b[0m:\x1b[1;34m~\x1b[0m$ ";
const SGR = /\x1b\[[\d;]*m/y;
const BAR = "─";
const SPIN = "·✢✳✶✻✽";

/** Breaks a line at spaces; colours do not count and go on in the next row. */
export function wrap(line: string, width: number, indent = ""): string[] {
  const rows: string[] = [];
  let row = "", len = 0, style = "", space = -1, spaceStyle = "";
  for (let i = 0; i < line.length; ) {
    SGR.lastIndex = i;
    const m = SGR.exec(line);
    if (m) {
      row += m[0];
      style = m[0] === "\x1b[0m" ? "" : m[0];
      i += m[0].length;
      continue;
    }
    if (len >= width) {
      const rest = space > 0 ? row.slice(space + 1) : "";
      rows.push((space > 0 ? row.slice(0, space) : row) + "\x1b[0m");
      row = indent + (space > 0 ? spaceStyle : style) + rest;
      len = indent.length + rest.replace(/\x1b\[[\d;]*m/g, "").length;
      space = -1;
      if (line[i] === " " && !rest) {
        i++;
        continue;
      }
    }
    if (line[i] === " " && len > indent.length) [space, spaceStyle] = [row.length, style];
    row += line[i++];
    len++;
  }
  rows.push(row + (style ? "\x1b[0m" : ""));
  return rows;
}

interface Line {
  text: string;
  /** Code is cut and not wrapped, like Claude Code does it. */
  code?: boolean;
  indent?: string;
}

export interface ShellEvents {
  out: (data: string) => void;
  /** An answer with code, for the copy buttons; null = the agent has ended */
  code: (answer: { id: string; text: string } | null) => void;
  exit: () => void;
}

export class Shell {
  cols = 80;
  rows = 24;
  private lines: Line[] = [];
  private input = "";
  private past: string[] = [];
  private back = 0;
  private scroll = 0;
  private mode: "shell" | "agent" | "busy" = "shell";
  private thinking = false;
  private tick = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private answers = 0;
  private t: Texts;
  private on: ShellEvents;

  constructor(t: Texts, on: ShellEvents, run?: string) {
    this.t = t;
    this.on = on;
    this.print(...t.welcome, "");
    if (run) this.command(run);
  }

  resize(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.draw();
  }

  /** The whole screen, for a page that has just connected. */
  screen(): string {
    const agent = this.mode === "agent";
    const width = this.cols;
    const typed = this.input.split("\n");
    const field = typed.flatMap((l, i) => wrap((i ? "  " : "❯ ") + l, width - 1, "  "));
    const below = agent ? [BAR.repeat(width), ...field, BAR.repeat(width), `\x1b[90m  ${this.t.hint}\x1b[0m`] : [];
    const all = this.lines.flatMap(({ text, code, indent }) => (code ? [cut(text, width)] : wrap(text, width, indent)));
    if (agent) all.push(...(this.thinking ? ["", `\x1b[38;5;208m${SPIN[this.tick % SPIN.length]} ${this.t.thinking}…\x1b[0m`] : []), "");
    else if (this.mode === "shell") all.push(...wrap(PROMPT + this.input, width));

    const room = Math.max(1, this.rows - below.length);
    this.scroll = Math.min(this.scroll, Math.max(0, all.length - room));
    const end = all.length - this.scroll;
    const shown = [...all.slice(Math.max(0, end - room), end)];
    let row = shown.length, col = visible(shown.at(-1) ?? "") + 1;
    if (agent) {
      while (shown.length < room) shown.push("");
      row = room + 1 + field.length;
      col = visible(field.at(-1) ?? "") + 1;
    }
    const screen = [...shown, ...below].slice(0, this.rows).map((l) => `${l}\x1b[0m\x1b[K`).join("\r\n");
    const cursor = this.scroll || this.mode === "busy" ? "\x1b[?25l" : `\x1b[${row};${Math.min(col, width)}H\x1b[?25h`;
    return `\x1b[?25l\x1b[?2004h\x1b[H${screen}\x1b[J${cursor}`;
  }

  type(data: string) {
    // Keys of the page for wheel and swipe, see tmux.conf in kisterminal-server
    const steps = data.match(/\x1b\[[56];3~/g);
    if (steps) {
      this.scroll = Math.max(0, steps.reduce((n, k) => n + (k[2] === "5" ? 3 : -3), this.scroll));
      return this.draw();
    }
    this.scroll = 0;
    const pasted = /\x1b\[200~([\s\S]*?)\x1b\[201~/.exec(data);
    if (pasted) this.input += pasted[1].replace(/\r\n?/g, "\n").replace(/[^\n\x20-\uffff]/g, "");
    else if (data === "\x03" || (data === "\x1b" && this.mode === "agent")) this.interrupt();
    else if (this.mode === "busy" || this.thinking) return;
    else if (data === "\x1b\r") this.input += "\n";
    else if (data === "\x0c") this.lines = [];
    else if (data === "\x7f") this.input = this.input.slice(0, -1);
    else if (data === "\x1b[A" || data === "\x1bOA") this.recall(1);
    else if (data === "\x1b[B" || data === "\x1bOB") this.recall(-1);
    else if (!data.startsWith("\x1b")) {
      for (const c of data) {
        if (c === "\r") this.enter();
        else if (c >= " ") this.input += c;
      }
    }
    this.draw();
  }

  stop() {
    clearInterval(this.timer);
  }

  private draw() {
    this.on.out(this.screen());
  }

  private print(...lines: string[]) {
    this.lines.push(...lines.map((text) => ({ text })));
    if (this.lines.length > 2000) this.lines.splice(0, 500);
  }

  private recall(step: number) {
    this.back = Math.min(this.past.length, Math.max(0, this.back + step));
    this.input = this.back ? this.past[this.past.length - this.back] : "";
  }

  private interrupt() {
    clearInterval(this.timer);
    if (this.mode === "shell") this.print(`${PROMPT}${this.input}^C`);
    if (this.mode === "busy") this.print("^C");
    if (this.mode === "agent") this.on.code(null);
    this.thinking = false;
    this.input = "";
    this.mode = "shell";
  }

  private enter() {
    const text = this.input.trim();
    this.input = "";
    this.back = 0;
    if (text) this.past.push(text);
    if (this.mode === "agent") {
      if (text) this.ask(text);
      return;
    }
    this.print(PROMPT + text);
    if (text) this.command(text);
  }

  private command(text: string) {
    const [cmd, ...args] = text.split(/\s+/);
    const files = this.t.files;
    if (cmd === "help") this.print(...this.t.help.split("\n"));
    else if (cmd === "clear") this.lines = [];
    else if (cmd === "exit") this.on.exit();
    else if (cmd === "ls") this.print(Object.keys(files).join("  "));
    else if (cmd === "cat") this.print(...(files[args[0]] ?? `cat: ${args[0] ?? ""}: No such file`).trimEnd().split("\n"));
    else if (cmd === "count") this.count();
    else if (cmd === "agent") {
      this.mode = "agent";
      this.lines = [];
      this.print(...this.t.agent.map((l) => `  ${l}`));
    } else this.print(this.t.unknown(cmd));
  }

  private count() {
    this.mode = "busy";
    this.print(`\x1b[90m${this.t.counting}\x1b[0m`);
    let n = 0;
    this.timer = setInterval(() => {
      n++;
      this.print(`${String(n).padStart(4)}  \x1b[38;5;208m${"━".repeat(1 + (n % 20))}\x1b[0m`);
      this.draw();
    }, 1000);
  }

  private ask(question: string) {
    this.print("");
    this.lines.push({ text: `\x1b[48;5;237m❯ ${question}\x1b[0m`, indent: "  " }, { text: "" });
    const { text } = this.t.answers.find((a) => a.when.test(question))!;
    this.thinking = true;
    this.tick = 0;
    let shown = 0;
    const from = this.lines.length;
    const all = drawAnswer(text);
    this.timer = setInterval(() => {
      if (++this.tick > 14) {
        this.thinking = false;
        shown++;
        this.lines.splice(from, Infinity, ...all.slice(0, shown));
      }
      if (shown >= all.length) {
        clearInterval(this.timer);
        this.on.code({ id: `answer-${++this.answers}`, text });
      }
      this.draw();
    }, 90);
  }
}

const visible = (row: string) => row.replace(/\x1b\[[\d;]*m/g, "").length;
const cut = (text: string, width: number) => (visible(text) > width - 1 ? `${text.slice(0, width - 2)}…` : text);

/** Drawn like Claude Code draws, so that the same rules find the code (packages/client/src/agents/claude.ts). */
function drawAnswer(markdown: string): Line[] {
  let code = false;
  let first = true;
  return markdown.split("\n").flatMap((l): Line[] => {
    if (l.startsWith("```")) {
      code = !code;
      return [];
    }
    const lead = first ? "● " : "  ";
    first = false;
    const line = { text: l ? lead + l : "", code, indent: "  " };
    // Claude Code keeps a row for the scroll bar below code that is cut
    return code && l.length > 60 ? [line, { text: "" }] : [line];
  });
}
