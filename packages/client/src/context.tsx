import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LANGS, type Lang, type Strings } from "./i18n.js";

export interface KisterminalOptions {
  /** Same as `basePath` on the server. */
  baseUrl?: string;
  lang?: Lang;
  /** The server answered 401: show the login again. */
  onUnauthorized?: () => void;
}

interface Kisterminal {
  t: Strings;
  /** Folder for uploads and downloads as shown to the user, e.g. "~/exchange". */
  exchangeDir: string;
  user: string;
  host: string;
  /** Builds the URL of an endpoint. */
  url: (path: string) => string;
  get: <T>(path: string) => Promise<T>;
  post: <T>(path: string, body?: unknown) => Promise<T>;
  /** Uploads one file and returns its path on the host. */
  upload: (file: File, onProgress: (pct: number) => void) => Promise<string>;
  time: (ms: number) => string;
}

const Context = createContext<Kisterminal | null>(null);

export function useKisterminal(): Kisterminal {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("kisterminal components need a KisterminalProvider");
  return ctx;
}

export function fmtBytes(b: number): string {
  if (b >= 1e9) return (b / 1e9).toFixed(1) + " GB";
  if (b >= 1e6) return (b / 1e6).toFixed(1) + " MB";
  return (b / 1e3).toFixed(0) + " kB";
}

export function KisterminalProvider({ baseUrl = "/api/term", lang = "en", onUnauthorized, children }: KisterminalOptions & {
  children: ReactNode;
}) {
  const unauthorized = useRef(onUnauthorized);
  unauthorized.current = onUnauthorized;
  const [info, setInfo] = useState({ user: "", host: "", exchangeDir: "~/exchange" });

  const api = useMemo(() => {
    const t = LANGS[lang];
    const url = (path: string) => baseUrl.replace(/\/+$/, "") + path;
    const fail = (status: number, body: { error?: string; code?: string }) => {
      if (status === 401) unauthorized.current?.();
      return new Error((body.code && t.errors[body.code]) || body.error || `HTTP ${status}`);
    };
    const request = async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const res = await fetch(url(path), init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw fail(res.status, body);
      return body as T;
    };
    return {
      t,
      url,
      // After a sleep a request can hang on a dead connection for minutes, and browsers open only six
      get: <T,>(path: string) => {
        const patience = new AbortController();
        const timer = setTimeout(() => patience.abort(new Error(t.connectionLost)), 8000);
        return request<T>(path, { signal: patience.signal }).finally(() => clearTimeout(timer));
      },
      post: <T,>(path: string, body: unknown = {}) =>
        request<T>(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      // XHR instead of fetch: only XHR reports the progress of an upload, and a
      // video from a tablet over WiFi takes a while.
      upload: (file: File, onProgress: (pct: number) => void) =>
        new Promise<string>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("POST", url(`/upload?name=${encodeURIComponent(file.name)}`));
          xhr.setRequestHeader("Content-Type", "application/octet-stream");
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
          };
          xhr.onload = () => {
            let body: { path?: string; error?: string; code?: string } = {};
            try {
              body = JSON.parse(xhr.responseText);
            } catch {
              /* keep it empty */
            }
            if (xhr.status === 200 && body.path) resolve(body.path);
            else reject(fail(xhr.status, body));
          };
          xhr.onerror = () => reject(new Error(t.connectionLost));
          xhr.send(file);
        }),
      time: (ms: number) =>
        new Date(ms).toLocaleString(t.locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }),
    };
  }, [baseUrl, lang]);

  useEffect(() => {
    api.get<typeof info>("/info").then(setInfo).catch(() => {}); // only used in texts
  }, [api]);

  const value = useMemo(() => ({ ...api, ...info }), [api, info]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
