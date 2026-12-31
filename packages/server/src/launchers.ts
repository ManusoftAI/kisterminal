/** An entry in the "New" menu: opens a shell and optionally types a command into it. */
export interface Launcher {
  label: string;
  /** Typed into the new shell, e.g. "codex". Without it the shell stays empty. */
  command?: string;
  /** Start folder, "~" works. The home folder by default. */
  cwd?: string;
  /** One of: sparkles, terminal, bot, code, server, shield, database, wrench, folder */
  icon?: string;
  tooltip?: string;
}

export const DEFAULT_LAUNCHERS: Launcher[] = [
  { label: "Claude Code", command: "claude", icon: "sparkles" },
  { label: "Shell", icon: "terminal" },
];

const FIELDS = ["label", "command", "cwd", "icon", "tooltip"] as const;

/**
 * The list usually comes from a file somebody edits by hand, so a broken entry
 * must not take the whole menu away. It is skipped with a warning.
 */
export function cleanLaunchers(list: unknown): Launcher[] {
  if (!Array.isArray(list)) {
    console.warn("[kisterminal] launchers: not a list, using the default");
    return DEFAULT_LAUNCHERS;
  }
  return list.flatMap((raw, i) => {
    const entry: Partial<Launcher> = {};
    for (const f of FIELDS) {
      const v = raw?.[f];
      if (v === undefined || v === null || v === "") continue;
      if (typeof v !== "string") {
        console.warn(`[kisterminal] launchers[${i}]: "${f}" is not text, entry skipped`);
        return [];
      }
      entry[f] = v;
    }
    if (entry.label) return [entry as Launcher];
    console.warn(`[kisterminal] launchers[${i}]: no "label", entry skipped`);
    return [];
  });
}
