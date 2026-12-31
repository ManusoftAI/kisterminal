/**
 * This is how Claude Code draws code (2.1.358):
 *
 *   - every line indented by two columns, in lists too; if the answer starts
 *     with code, the first line has "● " instead of the indentation
 *   - lines that are too long are cut with "…" at the end, and at the start as
 *     well once scrolled sideways; below them is a line that shows "← ━━── →"
 *     on hover. Sometimes they are wrapped instead, both happens
 *   - while scrolling, the last question sticks to the top ("❯ …") and "Jump to
 *     bottom (ctrl+end) ↓" lies in the middle of the last line
 *
 * If the buttons vanish after an update of Claude Code, compare these rules with
 * `tmux capture-pane -p`.
 */
import type { ScreenRow } from "../codeBlocks.js";
import type { ScreenRules } from "./index.js";

const RULE = /^─{10}/;
const PILL = /(?:jump to bottom|new messages?)\b.*↓/i;
const isBlank = (r: ScreenRow | undefined) => !!r && !r.text.trim();

export const claude: ScreenRules = {
  indent: "  ",
  marker: /^[●⏺] /,

  isScrollBar: (r) => isBlank(r) || /^\s+←\s[─━\s]+→\s*$/.test(r.text),

  conversation(rows) {
    const from = rows[0]?.text.startsWith("❯") ? 1 : 0;
    const pill = rows.findIndex((r) => PILL.test(r.text));
    if (pill >= 0) return [from, pill];
    // The input box lies between two solid lines at the bottom
    let to = rows.length;
    const rules = rows.flatMap((r, i) => (RULE.test(r.text) ? [i] : []));
    if (rules.length) {
      const [a, b] = [rules[rules.length - 2], rules[rules.length - 1]];
      to = a !== undefined && rows[a + 1]?.text.startsWith("❯") ? a : b;
    }
    while (to > from && isBlank(rows[to - 1])) to--;
    return [from, to];
  },
};
