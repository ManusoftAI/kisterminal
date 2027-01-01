/** Plays kisterminal-server inside the page: replaces fetch, WebSocket and XMLHttpRequest for its addresses. */
import type { Lang } from "kisterminal-client";
import { Shell } from "./shell.ts";
import { TEXTS } from "./texts.ts";

const BASE = "/api/term";

interface Session {
  id: string;
  createdAt: number;
  shell: Shell;
  sockets: Set<FakeSocket>;
  answers: { id: string; text: string }[];
}

interface Computer {
  sessions: Map<string, Session>;
  files: Map<string, { blob: Blob; mtime: number }>;
}
/** Two of these pages side by side in one page (docs/film) show the same computer, like two devices would. */
function computer(): Computer {
  const fresh = (): Computer => ({ sessions: new Map(), files: new Map() });
  try {
    const parent = window.parent as Window & { kisterminalDemo?: Computer };
    return parent === window ? fresh() : (parent.kisterminalDemo ??= fresh());
  } catch {
    return fresh(); // embedded in somebody else's page
  }
}
const { sessions, files } = computer();
const mine = new Set<FakeSocket>();
let lang: Lang = "en";
let offline = false;

function create(title: string, run?: string): string {
  const id = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Math.random().toString(16).slice(2, 6)}`;
  const send = (msg: unknown) => session.sockets.forEach((s) => s.emit(msg));
  const session: Session = {
    id,
    createdAt: Date.now(),
    sockets: new Set(),
    answers: [],
    shell: new Shell(TEXTS[lang], {
      out: (d) => send({ t: "out", d }),
      code: (answer) => {
        if (answer) session.answers.push(answer);
        else session.answers = [];
        send({ t: "code", agent: "claude", texts: answer ? [answer] : [], reset: !answer });
      },
      exit: () => {
        send({ t: "exit", code: 0 });
        end(id);
      },
    }, run),
  };
  sessions.set(id, session);
  return id;
}

function end(id: string) {
  const s = sessions.get(id);
  s?.shell.stop();
  sessions.delete(id);
  s?.sockets.forEach((ws) => ws.drop());
}

function api(path: string, body: { title?: string; run?: string }): unknown {
  const url = new URL(path, "http://demo");
  const [, id, action] = /^\/sessions\/([^/]+)\/(kill|detach)$/.exec(url.pathname) ?? [];
  if (id && action === "kill") return end(id), { ok: true };
  if (id) {
    sessions.get(id)?.sockets.forEach((ws) => (ws.emit({ t: "detached" }), ws.drop()));
    return { ok: true };
  }
  switch (url.pathname) {
    case "/info":
      return { user: "anna", host: "shed", exchangeDir: "~/exchange" };
    case "/launchers":
      return [{ label: "Demo agent", command: "agent", icon: "sparkles" }, { label: "Shell", icon: "terminal" }];
    case "/sessions":
      if (body.title) return { id: create(body.title, body.run) };
      return [...sessions.values()].map((s) => ({ id: s.id, title: s.id, createdAt: s.createdAt, cwd: "/home/anna", cols: 0, rows: 0, clients: s.sockets.size, attached: true, windows: 1 }));
    case "/files":
      return {
        kind: "dir", path: "", truncated: false,
        entries: [...files].map(([name, f]) => ({ name, dir: false, size: f.blob.size, mtime: f.mtime })).sort((a, b) => b.mtime - a.mtime),
      };
  }
  return null;
}

class FakeSocket {
  static OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  private session: Session | undefined;

  constructor(address: string) {
    const url = new URL(address);
    setTimeout(() => {
      this.session = sessions.get(url.searchParams.get("id") ?? "");
      if (offline || !this.session || this.readyState !== 0) return this.drop();
      this.readyState = 1;
      this.onopen?.();
      const { shell, answers, sockets, id } = this.session;
      sockets.add(this);
      mine.add(this);
      this.emit({ t: "attach", id, cols: shell.cols, rows: shell.rows, history: shell.screen() });
      this.emit({ t: "code", agent: "claude", texts: answers, reset: true });
    }, 60);
  }
  emit(msg: unknown) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(msg) });
  }
  send(raw: string) {
    const msg = JSON.parse(raw);
    if (msg.t === "in") this.session?.shell.type(msg.d);
    if (msg.t === "ping") this.emit({ t: "pong" });
    if (msg.t === "resize") this.session?.shell.resize(msg.cols, msg.rows);
  }
  close() {
    this.drop();
  }
  drop() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.session?.sockets.delete(this);
    mine.delete(this);
    this.onclose?.();
  }
}

class FakeUpload {
  status = 0;
  responseText = "";
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private name = "file";
  open(_method: string, url: string) {
    this.name = new URL(url, location.href).searchParams.get("name") || "file";
  }
  setRequestHeader() {}
  send(file: File) {
    if (offline) return void setTimeout(() => this.onerror?.(), 100);
    this.upload.onprogress?.({ lengthComputable: true, loaded: file.size, total: file.size });
    const name = this.name.replace(/[^\p{L}\p{N}._+-]+/gu, "_");
    files.set(name, { blob: file, mtime: Date.now() });
    this.status = 200;
    this.responseText = JSON.stringify({ path: `/home/anna/exchange/${name}` });
    setTimeout(() => this.onload?.(), 300);
  }
}

/** Everything goes on running, only nobody can see it for a while. */
export function cutConnection(ms = 5000) {
  offline = true;
  [...mine].forEach((ws) => ws.drop());
  setTimeout(() => (offline = false), ms);
}

export function install(language: Lang) {
  lang = language;
  Object.entries(TEXTS[lang].files).forEach(([name, text], i) =>
    files.set(name, { blob: new Blob([text], { type: "text/plain" }), mtime: Date.now() - (i + 1) * 3_600_000 })
  );
  if (!sessions.size) create("shell");

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const path = String(input);
    if (!path.startsWith(`${BASE}/`)) return realFetch(input, init);
    if (offline) throw new TypeError("offline");
    const body = api(path.slice(BASE.length), init?.body ? JSON.parse(String(init.body)) : {});
    return new Response(JSON.stringify(body ?? {}), { status: body === null ? 404 : 200 });
  };
  Object.assign(window, { WebSocket: FakeSocket, XMLHttpRequest: FakeUpload });

  // Downloads are plain links, so catch the click
  document.addEventListener("click", (e) => {
    const link = (e.target as Element).closest?.<HTMLAnchorElement>(`a[href^="${BASE}/download"]`);
    if (!link) return;
    e.preventDefault();
    const q = new URL(link.href).searchParams;
    const file = files.get(q.get("path") ?? "");
    if (!file) return;
    const url = URL.createObjectURL(file.blob);
    if (q.has("inline")) window.open(url, "_blank", "noopener");
    else Object.assign(document.createElement("a"), { href: url, download: q.get("path") }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }, true);
}
