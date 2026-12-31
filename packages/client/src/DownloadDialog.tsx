import { useCallback, useEffect, useState } from "react";
import { ArrowUp, Download, Eye, Folder, FileText } from "lucide-react";
import { fmtBytes, useWebterm } from "./context.js";

interface FileEntry {
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
}

type Listing =
  | { kind: "dir"; path: string; entries: FileEntry[]; truncated: boolean }
  | { kind: "file"; path: string };

/** Folder opened last, for convenience only. */
const DIR_KEY = "webterm.exchangeFolder";
const loadDir = () => {
  try {
    return localStorage.getItem(DIR_KEY) || "";
  } catch {
    return "";
  }
};
const saveDir = (p: string) => {
  try {
    localStorage.setItem(DIR_KEY, p);
  } catch {
    /* private window */
  }
};

const join = (dir: string, name: string) => (dir ? dir + "/" + name : name);
const parent = (dir: string) => dir.replace(/\/?[^/]+$/, "");

/**
 * Paths are often pasted as a whole (`/home/me/exchange/image.png`,
 * `~/exchange/…`). The server only takes relative ones, so cut off the folder;
 * whatever else is wrong the server rejects.
 */
export function toRel(raw: string, exchangeDir: string): string {
  const name = exchangeDir.replace(/^~\//, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return raw.trim().replace(new RegExp(`^(?:/(?:home|Users)/[^/]+/|/root/|~/)?${name}(?:/+|$)`), "").replace(/\/+$/, "");
}

/**
 * Gets files from the exchange folder, the counterpart of the paper clip. A path
 * can be pasted at the top, a file is then downloaded right away.
 *
 * Downloads are real <a download> links and no fetch: that way they end up in
 * the download folder (on the iPad in Files), and large ones do not have to fit
 * into the memory of the page.
 */
export default function DownloadDialog({ onClose }: { onClose: () => void }) {
  const { t, exchangeDir, get, url, time } = useWebterm();
  const fileUrl = (path: string, inline = false) =>
    url(`/download?path=${encodeURIComponent(path)}${inline ? "&inline=1" : ""}`);
  const [input, setInput] = useState(loadDir);
  const [listing, setListing] = useState<Extract<Listing, { kind: "dir" }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = useCallback(async (raw: string) => {
    setBusy(true);
    setError(null);
    try {
      const l = await get<Listing>(`/files?path=${encodeURIComponent(toRel(raw, exchangeDir))}`);
      if (l.kind === "file") {
        window.location.href = url(`/download?path=${encodeURIComponent(l.path)}`);
        return;
      }
      setListing(l);
      setInput(l.path);
      saveDir(l.path);
    } catch (e) {
      setError((e as Error).message);
      // The remembered folder is gone: start at the top next time
      if (raw === loadDir()) saveDir("");
    } finally {
      setBusy(false);
    }
  }, [get, url, exchangeDir]);

  useEffect(() => {
    open(loadDir());
  }, [open]);

  return (
    <div className="wt-overlay" onClick={onClose}>
      <div className="wt-modal wt-dl-modal" onClick={(e) => e.stopPropagation()}>
        <h3>{t.downloadTitle}</h3>
        <form
          className="wt-dl-path"
          onSubmit={(e) => {
            e.preventDefault();
            open(input);
          }}
        >
          <button
            type="button"
            className="wt-btn wt-icon"
            title={t.up}
            disabled={!listing || listing.path === ""}
            onClick={() => listing && open(parent(listing.path))}
          >
            <ArrowUp size={14} />
          </button>
          <span className="wt-dl-root wt-mono">{exchangeDir}/</span>
          <input
            className="wt-input wt-mono"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && onClose()}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={t.pathPlaceholder}
          />
          <button type="submit" className="wt-btn" disabled={busy}>{t.open}</button>
        </form>
        {error && <div className="wt-dl-error">{error}</div>}

        <div className="wt-dl-list">
          {listing && !listing.entries.length && <div className="wt-muted wt-dl-empty">{t.emptyFolder}</div>}
          {listing?.entries.map((f) =>
            f.dir ? (
              <button key={f.name} className="wt-dl-row" onClick={() => open(join(listing.path, f.name))}>
                <Folder size={15} className="wt-dl-ico wt-dir" />
                <span className="wt-dl-name">{f.name}</span>
              </button>
            ) : (
              <div key={f.name} className="wt-dl-row">
                <FileText size={15} className="wt-dl-ico" />
                <a className="wt-dl-name" href={fileUrl(join(listing.path, f.name))} download={f.name}>
                  {f.name}
                </a>
                <span className="wt-dl-meta">
                  {fmtBytes(f.size)} · {time(f.mtime)}
                </span>
                <a
                  className="wt-btn wt-sm wt-icon"
                  href={fileUrl(join(listing.path, f.name), true)}
                  target="_blank"
                  rel="noreferrer"
                  title={t.view}
                >
                  <Eye size={13} />
                </a>
                <a
                  className="wt-btn wt-sm wt-icon"
                  href={fileUrl(join(listing.path, f.name))}
                  download={f.name}
                  title={t.downloadFile}
                >
                  <Download size={13} />
                </a>
              </div>
            )
          )}
          {listing?.truncated && <div className="wt-muted wt-dl-empty">{t.truncated}</div>}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <span className="wt-muted" style={{ fontSize: 12 }}>
            {t.downloadHint}
          </span>
          <button className="wt-btn" onClick={onClose}>{t.close}</button>
        </div>
      </div>
    </div>
  );
}
