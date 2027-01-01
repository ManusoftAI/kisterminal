import type { ReactNode } from "react";

/** Everything the user reads. `errors` translates the error codes of the server. */
const en = {
  locale: undefined as string | undefined,
  errors: {} as Record<string, string>, // the server's own messages are English
  connectionLost: "Connection lost",

  // Session page
  newSession: "New",
  reload: "Reload sessions",
  since: (cwd: string, time: string) => `${cwd} · since ${time}`,
  sleeping: "runs in the background, click to pick it up",
  minimize: "Minimize: the shell keeps running, a click on the tab brings it back",
  upload: (dir: string): string => `Upload a file (to ${dir}) and write its path into the input. Dropping it on the terminal works too`,
  download: (dir: string): string => `Download a file from ${dir}`,
  popOut: "Open the active session in a window of its own (without tabs and bars)",
  popupBlocked: "The browser blocked the window. Allow pop-ups for this page.",
  maximize: "Maximize: fills the window, all keys (Esc too) stay with the shell",
  restore: "Restore",
  fullscreen: "Real full screen (without the browser's bars). Careful: Esc leaves it",
  leaveFullscreen: "Leave full screen",
  noShell: "No active shell",
  noShellHint: (user: string, host: string): ReactNode => (
    <>
      “Shell” opens a login shell as <span className="kt-mono">{user}</span> on {host}. Every session runs in tmux on
      the host: switching tabs, closing the browser and even a restart of the web server do not end it, you simply pick
      it up again. To really end it, type <span className="kt-mono">exit</span> or use ✕ → End on the tab.
    </>
  ),
  background: (n: number): string => (n === 1 ? "1 session runs in the background" : `${n} sessions run in the background`),
  backgroundHint: "Click a tab above to pick it up again, with everything that runs in it.",
  closeTitle: (name: string) => `Session “${name}”`,
  closeText: (
    <>
      <b>Detach</b> only closes the tab. The shell keeps running in tmux on the host and survives a restart of the web
      server too.
      <br />
      <b>End</b> kills the tmux session and everything that runs in it.
    </>
  ) as ReactNode,
  cancel: "Cancel",
  detach: "Detach",
  end: "End",
  gone: "This session no longer exists.",

  // Terminal
  connecting: "connecting …",
  retrying: "Connection lost, trying again (the shell keeps running)",
  ended: "Shell ended",
  detached: "detached, keeps running on the host",
  endedLine: (code: number): string => `session ended (exit ${code})`,
  detachedLine: "detached, keeps running in the background",
  copied: "Copied",
  copy: "Copy",
  copyBlock: "Copy the whole block",
  copiedHint: "copied",
  copyFailed: "Copying did not work",
  nothingSelected: (mac: boolean): string => `nothing selected, drag with ${mac ? "⌥" : "Shift"}`,
  uploading: (label: string, pct: number) => `uploading ${label}… ${pct} %`,
  uploaded: (n: number, dir: string): string => (n === 1 ? `saved in ${dir}` : `${n} files in ${dir}`),
  drop: (dir: string): string => `Drop it, it goes to ${dir}`,
  keys: { ctrl: "ctrl", paste: "paste", file: "file", get: "get", copy: "copy" },
  pasteTitle: "Paste into the shell",
  pasteText: (keys: string): ReactNode => (
    <>
      Over <span className="kt-mono">http://</span> the browser does not hand the clipboard to the page. Press {keys} in
      here and the text goes straight to the shell.
    </>
  ),
  pasteKeys: (mac: boolean): string => (mac ? "Cmd+V" : "Ctrl+V"),
  paste: "Paste",

  // Download dialog
  downloadTitle: "Download files and folders",
  up: "One level up",
  pathPlaceholder: "Subfolder or file",
  open: "Open",
  emptyFolder: "The folder is empty",
  view: "View in the browser (images, PDF; on the iPad save to Photos from there)",
  downloadFile: "Download",
  downloadFolder: "Download the folder as a ZIP",
  truncated: "… only the first 1000 entries",
  downloadHint: "Newest files on top · dot files hidden",
  close: "Close",
};

export type Strings = typeof en;

const de: Strings = {
  locale: "de-DE",
  errors: {
    too_many_sessions: "Zu viele offene Sitzungen — bitte erst eine trennen oder beenden",
    bad_session: "Unbekannte Sitzung oder ungültiger Name",
    bad_path: "Ungültiger Pfad — erlaubt sind nur Dateien im Austauschordner",
    bad_name: "Ungültiger Dateiname",
    symlink: "Symlinks sind gesperrt",
    not_a_folder: "Kein Ordner im Pfad",
    is_a_folder: "Das ist ein Ordner",
    not_a_file: "Keine normale Datei",
    not_found: "Nicht gefunden",
    forbidden: "Keine Rechte",
    too_large: "Datei zu groß",
    aborted: "Hochladen abgebrochen",
    unauthorized: "Nicht angemeldet",
    origin: "Fremde Herkunft",
  },
  connectionLost: "Verbindung abgebrochen",

  newSession: "Neu",
  reload: "Sitzungen neu laden",
  since: (cwd, time) => `${cwd} · seit ${time}`,
  sleeping: "läuft im Hintergrund, klicken zum Übernehmen",
  minimize: "Minimieren — die Shell läuft weiter, ein Klick auf den Tab holt sie zurück",
  upload: (dir) => `Datei hochladen (nach ${dir}) und den Pfad in die Eingabe schreiben — Ziehen aufs Terminal geht auch`,
  download: (dir) => `Datei aus ${dir} herunterladen`,
  popOut: "Aktive Sitzung in einem eigenen Fenster öffnen (ohne Tabs und Leisten)",
  popupBlocked: "Der Browser hat das Fenster blockiert — Pop-ups für diese Seite erlauben.",
  maximize: "Maximieren — füllt das Fenster, alle Tasten (auch Esc) bleiben bei der Shell",
  restore: "Verkleinern",
  fullscreen: "Echtes Vollbild (ohne Browser-Leiste) — Achtung: Esc verlässt das Vollbild",
  leaveFullscreen: "Vollbild verlassen",
  noShell: "Keine Shell aktiv",
  noShellHint: (user, host) => (
    <>
      „Shell“ öffnet eine Login-Shell als <span className="kt-mono">{user}</span> auf {host}. Jede Sitzung läuft in tmux
      auf dem Host: Tab wechseln, Browser schließen und selbst ein Neustart des Webservers beenden sie nicht — beim
      nächsten Öffnen steigst du wieder ein. Zum wirklichen Beenden <span className="kt-mono">exit</span> eingeben oder
      am Tab auf ✕ → Beenden.
    </>
  ),
  background: (n) => (n === 1 ? "1 Sitzung läuft im Hintergrund" : `${n} Sitzungen laufen im Hintergrund`),
  backgroundHint: "Oben auf einen Tab klicken, um wieder einzusteigen — inklusive allem, was darin läuft.",
  closeTitle: (name) => `Sitzung „${name}“`,
  closeText: (
    <>
      <b>Trennen</b> schließt nur den Tab — die Shell läuft in tmux auf dem Host weiter und übersteht auch einen
      Neustart des Webservers.
      <br />
      <b>Beenden</b> killt die tmux-Sitzung samt allem, was darin läuft.
    </>
  ),
  cancel: "Abbrechen",
  detach: "Trennen",
  end: "Beenden",
  gone: "Diese Sitzung gibt es nicht mehr.",

  connecting: "verbinde …",
  retrying: "Verbindung getrennt — versuche erneut (die Shell läuft weiter)",
  ended: "Shell beendet",
  detached: "getrennt — läuft auf dem Host weiter",
  endedLine: (code) => `Sitzung beendet (Exit ${code})`,
  detachedLine: "getrennt, läuft im Hintergrund weiter",
  copied: "Kopiert",
  copy: "Kopieren",
  copyBlock: "Ganzen Block kopieren",
  copiedHint: "kopiert",
  copyFailed: "Kopieren hat nicht geklappt",
  nothingSelected: (mac) => `nichts markiert — mit ${mac ? "⌥" : "Shift"} ziehen`,
  uploading: (label, pct) => `lade hoch ${label}… ${pct} %`,
  uploaded: (n, dir) => (n === 1 ? `in ${dir} gespeichert` : `${n} Dateien in ${dir}`),
  drop: (dir) => `Loslassen — landet in ${dir}`,
  keys: { ctrl: "strg", paste: "einf.", file: "datei", get: "holen", copy: "kop." },
  pasteTitle: "In die Shell einfügen",
  pasteText: (keys) => (
    <>
      Über <span className="kt-mono">http://</span> gibt der Browser die Zwischenablage nicht an die Seite heraus. Hier
      hinein {keys} drücken — der Text geht sofort an die Shell.
    </>
  ),
  pasteKeys: (mac) => (mac ? "Cmd+V" : "Strg+V"),
  paste: "Einfügen",

  downloadTitle: "Dateien und Ordner herunterladen",
  up: "Eine Ebene höher",
  pathPlaceholder: "Unterordner oder Datei",
  open: "Öffnen",
  emptyFolder: "Ordner ist leer",
  view: "Im Browser ansehen (Bilder/PDF; auf dem iPad von dort in Fotos sichern)",
  downloadFile: "Herunterladen",
  downloadFolder: "Ordner als ZIP herunterladen",
  truncated: "… nur die ersten 1000 Einträge",
  downloadHint: "Neueste Dateien oben · Punktdateien ausgeblendet",
  close: "Schließen",
};

export const LANGS = { en, de };
export type Lang = keyof typeof LANGS;
