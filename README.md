# kisterminal (working title)

A terminal for the browser that keeps running when the browser does not, made for
Claude Code and for tablets and phones. Two packages for embedding it into an
existing web app:

- **`kisterminal-server`**: sessions, WebSocket, file exchange. Plain `node:http`,
  also works as Express middleware.
- **`kisterminal-client`**: the React view (tabs, terminal, touch keys, dialogs), in
  English and German.

Status: not published yet. There is no standalone app with a login so far, only
the packages and a development page.

## What it does

- Every shell runs in **tmux on the host**. Closing the browser, losing WiFi or
  restarting the web server only detaches it. Sessions from SSH can be picked up.
- **Copy buttons on Claude Code's code blocks.** The text comes from the
  transcript, because on the screen long lines are cut off.
- **Touch:** key bar (Esc, Tab, sticky Ctrl, arrows …), swipe to scroll, tap to
  open links, the view follows the on-screen keyboard.
- Copy and paste even over plain `http://`, where browsers have no clipboard API.
- **Upload and download** in one folder (`~/exchange`) and nowhere else.
- Mac keyboards that type `@ [ ] { }` with Option, and iPhone Mirroring.

## Server

```js
import { createTerminal, containerHost } from "kisterminal-server";

const terminal = createTerminal({ authorize: (req) => isLoggedIn(req) });
app.use(terminal.handler);                       // or: http.createServer(terminal.handler)
server.on("upgrade", (req, socket, head) => {
  if (!terminal.handleUpgrade(req, socket, head)) socket.destroy();
});
```

`authorize` has no default: **whoever passes it gets a shell.** Requests from
foreign origins are rejected as well. All options are documented in
`packages/server/src/index.ts`.

### The "New" menu

Claude Code and Shell by default. `launchers` replaces the list; an entry opens a
shell and types a command into it:

```js
launchers: async () => JSON.parse(await readFile("launchers.json", "utf8")),
```

```json
[
  { "label": "Claude Code", "command": "claude", "icon": "sparkles" },
  { "label": "Codex", "command": "codex", "cwd": "~/code", "icon": "bot" },
  { "label": "Shell", "icon": "terminal" }
]
```

As a function it is asked every time the menu opens, so the file can be edited
without a restart. Broken entries are skipped with a warning. Icons: `sparkles`,
`terminal`, `bot`, `code`, `server`, `shield`, `database`, `wrench`, `folder`.

### Copy buttons for other programs

Any program runs in here, but the copy buttons need to know it: where it keeps its
transcript, and how it draws code. So far that is only Claude Code. A new one takes
two small files, one in each package; `packages/server/src/agents/index.ts`
explains how. The option `agents` picks the programs, `[]` switches the buttons off.

The host needs tmux ≥ 3.4 (older versions are untested), bash and python3. By default shells open on the
machine the server runs on. From a container use
`host: containerHost({ user: "me" })`; it needs `privileged: true`, `pid: host`
and systemd on the host.

Node aborts requests after five minutes. For large uploads raise
`server.requestTimeout`.

## Client

```jsx
import { TerminalView } from "kisterminal-client";
import "kisterminal-client/style.css";

<TerminalView visible={tab === "terminal"} lang="en" onUnauthorized={showLogin} />
```

Place it in a flex column. `menuItems` adds entries to the "New" menu
that do something in the page, `extraTabs` adds tabs that are no shells, `--kt-*` variables set the colours.

## Development

```sh
docker build -f dev/Dockerfile -t kisterminal-dev .
docker run --rm kisterminal-dev npm test -w kisterminal-server
docker run --rm kisterminal-dev npm test -w kisterminal-client
./pack.sh <folder>     # build, test and pack both packages
```

`dev/server.mjs` is a page for trying things out. It has no login and only
listens on 127.0.0.1.

## Depends on internals

These may break with an update and are the first places to look at:

- `packages/server/src/agents/claude.ts` reads Claude Code's own files,
  `packages/client/src/agents/claude.ts` knows how it draws code (checked with 2.1.358)
- `oscLinkAt` in `packages/client/src/links.ts` and the iPhone Mirroring part of
  `createTerm.ts` rely on xterm.js internals (6.0.0, pinned)
