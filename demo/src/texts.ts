import type { Lang } from "kisterminal-client";

const INSTALL = "curl -fsSL https://raw.githubusercontent.com/ManusoftAI/kisterminal/main/install.sh | bash";
const LONG = `docker run --rm --name garden-backup --network host -v "$HOME/garden:/data:ro" -v "$HOME/backups:/out" alpine tar czf /out/garden.tar.gz -C /data .`;
const fence = (lang: string, code: string) => "```" + lang + "\n" + code + "\n```";

export interface Texts {
  banner: string;
  cut: string;
  welcome: string[];
  help: string;
  unknown: (cmd: string) => string;
  counting: string;
  agent: string[];
  hint: string;
  thinking: string;
  /** Tried from top to bottom, the last one always fits. */
  answers: { when: RegExp; text: string }[];
  files: Record<string, string>;
}

export const TEXTS: Record<Lang, Texts> = {
  en: {
    banner: "Demo. The page is real, the computer behind it is played.",
    cut: "Cut the connection",
    welcome: ["Welcome to a computer that does not exist.", "", "Try \x1b[1magent\x1b[0m, \x1b[1mcount\x1b[0m or \x1b[1mhelp\x1b[0m."],
    help: [
      "agent    talk to a scripted agent, with copy buttons on its code",
      "count    counts and never stops: cut the connection and look again",
      "ls, cat, clear, exit",
      "",
      "Under New: more shells, and \"Cut the connection\".",
    ].join("\n"),
    unknown: (cmd) => `${cmd}: not in this demo, try help`,
    counting: "Ctrl+C stops it. Closing the tab does not.",
    agent: ["\x1b[1mdemo agent\x1b[0m, played by a script", "\x1b[90mNo model, nothing you type leaves this page.\x1b[0m", "", "Ask for a \x1b[1mbackup\x1b[0m, or how to \x1b[1minstall\x1b[0m this."],
    hint: "Esc or Ctrl+C: back to the shell",
    thinking: "Thinking",
    answers: [
      {
        when: /backup|docker|command/i,
        text: `This packs the garden folder. The line is too long for most screens, the button still copies all of it:\n\n${fence("bash", LONG)}\n\nEvery night at three:\n\n${fence("cron", "0 3 * * * $HOME/bin/garden-backup.sh")}`,
      },
      { when: /install|set ?up|get/i, text: `One line, on Linux or a Mac, without sudo:\n\n${fence("bash", INSTALL)}\n\nThen open the address it shows, on any device.` },
      { when: /phone|ipad|tablet|touch/i, text: "Swipe to scroll, tap a link to open it. The row below the terminal has the keys your screen keyboard lacks: Esc, Tab, Ctrl and the arrows." },
      { when: /./, text: `I only know a few lines. Ask me for a backup, or how to install kisterminal. Meanwhile, some code to copy:\n\n${fence("python", "for bed in garden:\n    if bed.dry:\n        bed.water(liters=5)")}` },
    ],
    files: {
      "garden.py": "for bed in garden:\n    if bed.dry:\n        bed.water(liters=5)\n",
      "notes.md": "# Garden\n\n- [ ] fix the shed door\n- [x] order seeds\n",
    },
  },
  de: {
    banner: "Demo. Die Seite ist echt, der Rechner dahinter ist gespielt.",
    cut: "Verbindung kappen",
    welcome: ["Willkommen auf einem Rechner, den es nicht gibt.", "", "Probier \x1b[1magent\x1b[0m, \x1b[1mcount\x1b[0m oder \x1b[1mhelp\x1b[0m."],
    help: [
      "agent    mit einem gespielten Agenten reden, mit Kopier-Knöpfen am Code",
      "count    zählt und hört nicht auf: Verbindung kappen und wieder hinsehen",
      "ls, cat, clear, exit",
      "",
      "Unter Neu: weitere Shells und „Verbindung kappen“.",
    ].join("\n"),
    unknown: (cmd) => `${cmd}: gibt es in dieser Demo nicht, probier help`,
    counting: "Strg+C beendet es. Den Tab zu schließen nicht.",
    agent: ["\x1b[1mDemo-Agent\x1b[0m, von einem Skript gespielt", "\x1b[90mKein Modell, nichts Getipptes verlässt diese Seite.\x1b[0m", "", "Frag nach einem \x1b[1mBackup\x1b[0m oder wie man das hier \x1b[1minstalliert\x1b[0m."],
    hint: "Esc oder Strg+C: zurück zur Shell",
    thinking: "Denkt nach",
    answers: [
      {
        when: /backup|sicher|docker|befehl/i,
        text: `Das packt den Garten-Ordner ein. Die Zeile ist für die meisten Bildschirme zu lang, der Knopf kopiert trotzdem alles:\n\n${fence("bash", LONG)}\n\nJede Nacht um drei:\n\n${fence("cron", "0 3 * * * $HOME/bin/garden-backup.sh")}`,
      },
      { when: /install|einricht/i, text: `Eine Zeile, auf Linux oder einem Mac, ohne sudo:\n\n${fence("bash", INSTALL)}\n\nDanach die angezeigte Adresse öffnen, auf jedem Gerät.` },
      { when: /handy|iphone|ipad|tablet|touch/i, text: "Wischen scrollt, Antippen öffnet Links. Die Leiste unter dem Terminal hat die Tasten, die der Bildschirmtastatur fehlen: Esc, Tab, Strg und die Pfeile." },
      { when: /./, text: `Ich kann nur ein paar Sätze. Frag mich nach einem Backup oder wie man kisterminal installiert. Solange etwas Code zum Kopieren:\n\n${fence("python", "for bed in garden:\n    if bed.dry:\n        bed.water(liters=5)")}` },
    ],
    files: {
      "garden.py": "for bed in garden:\n    if bed.dry:\n        bed.water(liters=5)\n",
      "notizen.md": "# Garten\n\n- [ ] Schuppentür reparieren\n- [x] Samen bestellen\n",
    },
  },
};
