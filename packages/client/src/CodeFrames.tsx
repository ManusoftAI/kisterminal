import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Check, Copy } from "lucide-react";
import type { Terminal } from "@xterm/xterm";
import { useKisterminal } from "./context.js";
import type { ScreenRules } from "./agents/index.js";
import { findBlocks, type CodeBlock, type ScreenRow } from "./codeBlocks.js";

export interface AgentCode {
  rules: ScreenRules;
  blocks: CodeBlock[];
}

/** Position in pixels, relative to the box around the terminal. */
interface Frame {
  key: string;
  code: string;
  lang: string;
  left: number;
  top: number;
  width: number;
  height: number;
  openTop: boolean;
  openBottom: boolean;
  /** Button: distance from the top edge of the frame (negative = above it) and height */
  btnTop: number;
  btnHeight: number;
  /** Height of the strip above the first line, for the language label */
  strip: number;
}

/** Columns the button needs. */
const BTN_COLS = 14;
const BTN_COLS_SMALL = 5;
const BTN_HEIGHT = 22;
/** Short commands get no frame across the full width, the button should be close by. */
const MIN_COLS = 64;

function readScreen(term: Terminal): ScreenRow[] {
  const buf = term.buffer.active;
  const cell = buf.getNullCell();
  const rows: ScreenRow[] = [];
  for (let i = 0; i < term.rows; i++) {
    const line = buf.getLine(buf.viewportY + i);
    if (!line) {
      rows.push({ text: "", width: 0 });
      continue;
    }
    let width = term.cols;
    for (; width > 0; width--) {
      const c = line.getCell(width - 1, cell);
      if (c && (c.getWidth() === 0 || c.getChars().trim())) break;
    }
    rows.push({ text: line.translateToString(true), width });
  }
  return rows;
}

function layout(term: Terminal, box: HTMLElement, { blocks, rules }: AgentCode, small: boolean): Frame[] {
  const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
  if (!screen || !screen.clientWidth || !term.cols || !term.rows) return [];
  const rows = readScreen(term);
  const found = findBlocks(rows, blocks, rules);
  if (!found.length) return [];

  const s = screen.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const x0 = s.left - b.left - box.clientLeft;
  const y0 = s.top - b.top - box.clientTop;
  const cw = s.width / term.cols;
  const ch = s.height / term.rows;
  const btnCols = small ? BTN_COLS_SMALL : BTN_COLS;
  const seen = new Map<string, number>();

  return found.map((f, i) => {
    const widest = Math.max(...rows.slice(f.top, f.bottom + 1).map((r) => r.width));
    const right = Math.min(term.cols, Math.max(widest + 2, rows[f.top].width + btnCols, MIN_COLS));
    const free = (r: number) => (rows[r]?.width ?? 0) <= right - btnCols;

    // The scroll bar below cut code belongs into the frame
    const bottom = f.cut && !f.openBottom && rows[f.bottom + 1] && rules.isScrollBar?.(rows[f.bottom + 1]) ? f.bottom + 1 : f.bottom;
    const prev = i ? found[i - 1].bottom + (found[i - 1].cut ? 1 : 0) : -1;
    const header = !f.openTop && f.top > 0 && f.top - 1 > prev && !rows[f.top - 1].text.trim();

    const top = header ? y0 + (f.top - 1) * ch + 4 : y0 + f.top * ch - (f.openTop ? 0 : 1);
    const end = y0 + (bottom + 1) * ch + (f.openBottom ? 0 : 3);

    let btnTop: number;
    let btnHeight = Math.min(ch, BTN_HEIGHT);
    if (header) {
      const room = free(f.top);
      btnHeight = room ? BTN_HEIGHT : Math.max(14, ch - 5); // the icon needs 12
      btnTop = room ? 3 : Math.min(3, ch - 2 - btnHeight);
    } else if (free(f.top)) {
      btnTop = 1;
      if (f.bottom > f.top && free(f.top + 1)) btnHeight = BTN_HEIGHT;
    } else if (!f.openTop && f.top > 0 && free(f.top - 1)) {
      btnTop = -ch; // no room in the block: sits on the row above like a tab
    } else {
      btnTop = 0;
    }

    const n = (seen.get(f.block.id) ?? 0) + 1;
    seen.set(f.block.id, n);
    return {
      key: `${f.block.id}#${n}`,
      code: f.block.code,
      lang: header ? f.block.lang : "",
      left: Math.round(x0 + cw),
      top: Math.round(top),
      width: Math.round((right - 1) * cw),
      height: Math.round(end - top),
      openTop: f.openTop,
      openBottom: f.openBottom,
      btnTop: Math.round(btnTop),
      btnHeight: Math.round(btnHeight),
      strip: Math.floor(ch - 5),
    };
  });
}

/**
 * Frame and copy button around the code blocks an agent shows right now. Lies
 * above the terminal and lets everything but the buttons through, so selecting,
 * links and mouse clicks keep working.
 */
export default function CodeFrames({ termRef, boxRef, code, visible, onCopy }: {
  termRef: RefObject<Terminal | null>;
  boxRef: RefObject<HTMLElement>;
  /** null = no agent runs here, or an unknown one */
  code: AgentCode | null;
  visible: boolean;
  /** true = it worked */
  onCopy: (code: string) => boolean;
}) {
  const { t } = useKisterminal();
  const [frames, setFrames] = useState<Frame[]>([]);
  const [small, setSmall] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    const term = termRef.current;
    const box = boxRef.current;
    if (!term || !box) return;
    if (!visible || !code?.blocks.length) {
      setFrames([]);
      return;
    }
    let raf = 0;
    let last = "";
    const update = () => {
      raf = 0;
      const isSmall = box.clientWidth < 560;
      const next = layout(term, box, code, isSmall);
      const sig = JSON.stringify(next);
      if (sig === last) return;
      last = sig;
      setSmall(isSmall);
      setFrames(next);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const subs = [term.onRender(schedule), term.onResize(schedule)];
    const ro = new ResizeObserver(schedule);
    ro.observe(box);
    schedule();
    return () => {
      cancelAnimationFrame(raf);
      subs.forEach((d) => d.dispose());
      ro.disconnect();
    };
  }, [termRef, boxRef, code, visible]);

  const copy = (f: Frame) => {
    if (!onCopy(f.code)) return;
    setCopied(f.key);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 1800);
  };

  /** While scrolling, buttons move under the pointer; the wheel still belongs to the terminal. */
  const passWheel = useCallback(
    (e: React.WheelEvent) => {
      termRef.current?.element
        ?.querySelector(".xterm-screen")
        ?.dispatchEvent(new WheelEvent("wheel", e.nativeEvent));
    },
    [termRef]
  );

  return (
    <div className="kt-code-frames">
      {frames.map((f) => (
        <div
          key={f.key}
          className={"kt-code-frame" + (f.openTop ? " open-top" : "") + (f.openBottom ? " open-bottom" : "")}
          style={{ left: f.left, top: f.top, width: f.width, height: f.height }}
        >
          {f.lang && <span className="kt-code-lang" style={{ fontSize: Math.min(10, f.strip - 1), lineHeight: `${f.strip}px` }}>{f.lang}</span>}
          <button
            type="button"
            className={"kt-code-copy" + (copied === f.key ? " done" : "")}
            style={{ top: f.btnTop, height: f.btnHeight }}
            title={t.copyBlock}
            aria-label={t.copyBlock}
            // Focus stays with the terminal, the on-screen keyboard does not pop up
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => copy(f)}
            onWheel={passWheel}
          >
            {copied === f.key ? <Check size={12} /> : <Copy size={12} />}
            {!small && <span>{copied === f.key ? t.copied : t.copy}</span>}
          </button>
        </div>
      ))}
    </div>
  );
}
