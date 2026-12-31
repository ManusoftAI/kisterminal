/**
 * Finds the code blocks of an answer on the terminal screen.
 *
 * The server delivers the original answers (kisterminal-server, src/agents), the
 * screen only tells where they are. Lines are compared without whitespace, so
 * indentation and tabs do not matter. Lines may be wrapped or cut with "…".
 * What differs from program to program is in src/agents. No DOM and no xterm.js
 * in here, so it can be tested.
 */
import type { ScreenRules } from "./agents/index.js";

export interface CodeBlock {
  id: string;
  lang: string;
  code: string;
  /** Lines without whitespace */
  lines: string[];
  /** Text right before/after (letters and digits only), tells similar blocks apart */
  before: string;
  after: string;
}

export interface ScreenRow {
  text: string;
  /** Columns up to the last character */
  width: number;
}

export interface FoundBlock {
  block: CodeBlock;
  /** Screen rows, 0-based, inclusive */
  top: number;
  bottom: number;
  /** The block continues above/below the visible part. */
  openTop: boolean;
  openBottom: boolean;
  /** At least one line is cut. */
  cut: boolean;
}

const CONTEXT = 24;

/** Without whitespace and the invisible characters tmux or xterm.js swallow. */
const compact = (s: string) => s.normalize("NFC").replace(/[\s\uFE0E\uFE0F\u200B-\u200D\u2060\uFEFF]/g, "");
const letters = (s: string) => s.normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");

// ---------- Answer → blocks ----------

/** Start of a code fence, also in lists and quotes: lead, fence, language. */
const FENCE = /^((?:[ \t]|>|[-*+][ \t]+|\d+[.)][ \t]+)*)(`{3,}(?=[^`]*$)|~{3,})[ \t]*(\S*)/;

/**
 * Parsed by hand on purpose: `marked` turns leading tabs into spaces, and a
 * Makefile copied that way is broken.
 */
export function parseBlocks(id: string, text: string): CodeBlock[] {
  const raw = text.replace(/\r\n?/g, "\n").split("\n");
  const found: { lang: string; body: string[]; from: number; to: number }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const m = FENCE.exec(raw[i]);
    if (!m) continue;
    const [, lead, fence, lang] = m;
    const close = new RegExp(`^[ \\t>]*\\${fence[0]}{${fence.length},}[ \\t]*$`);
    // The indentation of the fence belongs to the list or quote, not to the code
    const strip = lead.includes(">") ? /^[ \t]*(?:>[ ]?)+/ : new RegExp(`^ {0,${lead.length}}`);
    const body: string[] = [];
    let j = i + 1;
    for (; j < raw.length && !close.test(raw[j]); j++) body.push(raw[j].replace(strip, ""));
    found.push({ lang, body, from: i, to: j });
    i = j;
  }
  const out: CodeBlock[] = [];
  found.forEach((f, i) => {
    // Blank lines at the edges are usually not drawn. A trailing newline would
    // also run a command right when it is pasted.
    const code = f.body.join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
    if (!code) return;
    out.push({
      id: `${id}:${i}`,
      lang: f.lang,
      code,
      lines: code.split("\n").map(compact),
      before: letters(raw.slice(i ? found[i - 1].to + 1 : 0, f.from).join("")).slice(-CONTEXT),
      after: letters(raw.slice(f.to + 1, found[i + 1]?.from).join("")).slice(0, CONTEXT),
    });
  });
  return out;
}

// ---------- Blocks → screen ----------

/** Does the screen row show this line of code, in full or cut? */
function fits(row: string, line: string): "full" | "cut" | null {
  if (row === line) return "full";
  const head = row.startsWith("…");
  const tail = row.endsWith("…");
  if (!head && !tail) return null;
  const core = row.replace(/^…/, "").replace(/…$/, "");
  if (head && tail) return line.includes(core) ? "cut" : null;
  if (head) return line.endsWith(core) ? "cut" : null;
  return core && line.startsWith(core) ? "cut" : null;
}

interface Hit extends FoundBlock {
  chars: number;
}

/**
 * Lays the block against screen row `top`, starting with line `line` of the code.
 * `off` is the part of that line already shown, in case it is wrapped.
 */
function align(
  rows: ScreenRow[], packed: string[], to: number, indent: string, block: CodeBlock, top: number, line: number, off = 0
): Hit | null {
  const hit: Hit = { block, top, bottom: top, openTop: line + off > 0, openBottom: false, cut: false, chars: 0 };
  let row = top;
  while (line < block.lines.length) {
    if (row >= to) {
      hit.openBottom = true;
      break;
    }
    const r = packed[row];
    if (r && !rows[row].text.startsWith(indent)) return null;
    const want = off ? block.lines[line].slice(off) : block.lines[line];
    const fit = off ? (r === want ? "full" : null) : fits(r, want);
    if (fit) {
      if (fit === "cut") hit.cut = true;
      line++;
      off = 0;
    } else if (r && want.startsWith(r)) {
      off += r.length;
    } else {
      return null;
    }
    hit.chars += r.replace(/…/g, "").length;
    row++;
  }
  hit.bottom = row - 1;
  // A single "}" at the edge proves nothing
  if (!hit.chars || ((hit.openTop || hit.openBottom) && hit.chars < 3)) return null;
  return hit;
}

function contextScore(rows: ScreenRow[], from: number, to: number, hit: Hit): number {
  const join = (a: number, b: number) =>
    letters(rows.slice(Math.max(from, a), Math.min(to, b)).map((r) => r.text).join(""));
  let score = 0;
  const { before, after } = hit.block;
  if (!hit.openTop && before && join(hit.top - 4, hit.top).endsWith(before)) score++;
  if (!hit.openBottom && after && join(hit.bottom + 1, hit.bottom + 6).includes(after)) score++;
  return score;
}

/**
 * All visible blocks from top to bottom. If blocks with *different* content fit
 * equally well (two versions of a script whose difference is out of sight), none
 * is returned: better no button than one that copies the wrong text.
 */
export function findBlocks(screen: ScreenRow[], blocks: CodeBlock[], rules: ScreenRules): FoundBlock[] {
  if (!blocks.length) return [];
  const { indent } = rules;
  const rows = screen.map((r) => ({ ...r, text: r.text.replace(rules.marker, indent) }));
  // The indentation may be visible, e.g. a line along the left edge
  const packed = rows.map(({ text }) => compact(text.startsWith(indent) ? text.slice(indent.length) : text));
  const [from, to] = rules.conversation(rows);
  const out: FoundBlock[] = [];
  for (let top = from; top < to; top++) {
    let hits: Hit[] = [];
    const cutRow = packed[top].includes("…");
    for (const b of blocks) {
      // Cheap check first, this runs for every rendered frame
      if (packed[top] && (cutRow || b.lines[0].startsWith(packed[top]))) {
        const h = align(rows, packed, to, indent, b, top, 0);
        if (h) hits.push(h);
      }
      // Cut off at the top: only possible in the first visible row
      if (top === from) {
        b.lines.forEach((line, l) => {
          const off = packed[top] ? line.indexOf(packed[top], 1) : -1;
          const h =
            (l > 0 ? align(rows, packed, to, indent, b, top, l) : null) ??
            (off > 0 ? align(rows, packed, to, indent, b, top, l, off) : null);
          if (h) hits.push(h);
        });
      }
    }
    if (!hits.length) continue;
    const chars = Math.max(...hits.map((h) => h.chars));
    hits = hits.filter((h) => h.chars === chars);
    if (new Set(hits.map((h) => h.block.code)).size > 1) {
      const scored = hits.map((h) => ({ h, s: contextScore(rows, from, to, h) }));
      const best = Math.max(...scored.map((x) => x.s));
      hits = scored.filter((x) => x.s === best).map((x) => x.h);
    }
    const { chars: _c, ...found } = hits[hits.length - 1];
    if (new Set(hits.map((h) => h.block.code)).size === 1) out.push(found);
    top = found.bottom;
  }
  return out;
}
