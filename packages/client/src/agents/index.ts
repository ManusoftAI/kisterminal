/**
 * How the programs draw code on the screen, the client half of the copy buttons.
 * The other half and how to add a program: kisterminal-server, src/agents/index.ts.
 */
import type { ScreenRow } from "../codeBlocks.js";
import { claude } from "./claude.js";

export interface ScreenRules {
  /** Every line of code starts with this. "" if it is not indented. */
  indent: string;
  /** Sign in front of an answer, stands in place of the indentation in its first line. */
  marker: RegExp;
  /** Rows that show the conversation: [from, to). Without input box and status lines. */
  conversation: (rows: ScreenRow[]) => [number, number];
  /** Is this row, right below cut code, its scroll bar? Then it belongs into the frame. */
  isScrollBar?: (row: ScreenRow) => boolean;
}

/** By the `name` of the agent on the server. */
const RULES: Record<string, ScreenRules> = { claude };

/** null = unknown program, so no buttons */
export const rulesFor = (agent: unknown): ScreenRules | null =>
  typeof agent === "string" && Object.hasOwn(RULES, agent) ? RULES[agent] : null;
