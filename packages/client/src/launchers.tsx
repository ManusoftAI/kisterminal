import {
  Bot, Code, Database, Folder, Server, ShieldHalf, Sparkles, TerminalSquare, Wrench, type LucideIcon,
} from "lucide-react";

/** Entry of the "New" menu as the server delivers it (option `launchers`). */
export interface Launcher {
  label: string;
  command?: string;
  cwd?: string;
  icon?: string;
  tooltip?: string;
}

/** Names are part of the server's configuration, so do not rename them. */
const ICONS: Record<string, LucideIcon> = {
  sparkles: Sparkles, terminal: TerminalSquare, bot: Bot, code: Code, server: Server,
  shield: ShieldHalf, database: Database, wrench: Wrench, folder: Folder,
};

export function LauncherIcon({ name = "" }: { name?: string }) {
  const Icon = Object.hasOwn(ICONS, name) ? ICONS[name] : TerminalSquare;
  return <Icon size={14} />;
}
