import type { Terminal } from "@xterm/xterm";

/** Links always open in a new tab, never in the page that holds the terminal. */
export function openLink(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

const URL_RE = /https?:\/\/[^\s"'<>`─-▟]+/g;

/** Punctuation at the end is not part of the address, closing brackets only if they were opened. */
export function trimUrl(u: string): string {
  for (;;) {
    const last = u[u.length - 1];
    if (/[.,;:!?'"]/.test(last)) u = u.slice(0, -1);
    else if (last === ")" && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
    else if (last === "]" && (u.match(/\[/g)?.length ?? 0) < (u.match(/\]/g)?.length ?? 0)) u = u.slice(0, -1);
    else return u;
  }
}

export interface FoundUrl {
  url: string;
  /** 0-based, inclusive: column and buffer row of start and end */
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/**
 * All addresses in the logical line that contains buffer row `y` (0-based).
 * Wrapped rows are joined, wide characters mapped to their column.
 */
export function urlsAround(term: Terminal, y: number): FoundUrl[] {
  const buf = term.buffer.active;
  let first = y;
  while (first > 0 && buf.getLine(first)?.isWrapped) first--;
  let last = y;
  while (buf.getLine(last + 1)?.isWrapped) last++;
  let text = "";
  const pos: { x: number; y: number }[] = [];
  const cell = buf.getNullCell();
  for (let row = first; row <= last; row++) {
    const line = buf.getLine(row);
    if (!line) break;
    for (let x = 0; x < term.cols; x++) {
      const c = line.getCell(x, cell);
      if (!c || c.getWidth() === 0) continue;
      const ch = c.getChars() || " ";
      text += ch;
      for (let i = 0; i < ch.length; i++) pos.push({ x, y: row });
    }
  }
  const out: FoundUrl[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    if (url.length < 10) continue;
    out.push({ url, start: pos[m.index], end: pos[m.index + url.length - 1] });
  }
  return out;
}

/**
 * OSC 8 link (text ≠ address, that is how Claude Code writes its sources) below
 * column x / buffer row y. The public API does not reveal the address, so this
 * goes through internals of xterm.js (checked with 6.0.0, hence the pinned
 * version): the cell carries a urlId, the OscLinkService knows its address.
 */
export function oscLinkAt(term: Terminal, x: number, y: number): string | null {
  try {
    const cell = term.buffer.active.getLine(y)?.getCell(x) as any;
    const id = cell?.hasExtendedAttrs?.() ? cell.extended?.urlId : 0;
    if (!id) return null;
    const uri: string | undefined = (term as any)._core?._oscLinkService?.getLinkData(id)?.uri;
    return uri && /^https?:\/\//i.test(uri) ? uri : null;
  } catch {
    return null;
  }
}
