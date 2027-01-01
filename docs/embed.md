# The terminal in your own web app

kisterminal is an app around two packages, and you can use them without it:

- **`kisterminal-server`**: sessions, WebSocket, files. Plain `node:http`, also works as Express middleware.
- **`kisterminal-client`**: the React view with tabs, terminal, keys and dialogs, in English and German.

They are not on npm yet. `./pack.sh <folder>` builds, tests and packs both as `.tgz` (needs Docker):

```
git clone https://github.com/ManusoftAI/kisterminal && kisterminal/pack.sh my-app/vendor
npm install ./vendor/kisterminal-server-*.tgz ./vendor/kisterminal-client-*.tgz
```

[`app/lib/server.mjs`](../app/lib/server.mjs) and [`app/web/src/main.tsx`](../app/web/src/main.tsx) show both in use, in about 150 lines.

## Server

```js
import { createTerminal } from "kisterminal-server";

const terminal = createTerminal({ authorize: (req) => isLoggedIn(req) });
app.use(terminal.handler);                       // or: http.createServer(terminal.handler)
server.on("upgrade", (req, socket, head) => {
  if (!terminal.handleUpgrade(req, socket, head)) socket.destroy();
});
```

**Whoever passes `authorize` gets a shell**, that is why it has no default. Requests from foreign origins are refused as well.

| Option | Default | |
|---|---|---|
| `authorize` | none | `(req) => boolean`, asked for every request and every WebSocket |
| `launchers` | Claude Code, Shell | the "New" menu, a list or a function that returns one. A function is asked every time, so you can read a file there. Fields as in [settings.md](settings.md#the-new-menu) |
| `agents` | `[claudeCode()]` | whose code gets copy buttons; `[]` switches them off |
| `host` | `localHost()` | where the shells run, see below |
| `basePath` | `/api/term` | prefix of all addresses, `baseUrl` in the client |
| `exchangeDir`, `maxUploadBytes` | `exchange`, 10 GiB | files |
| `maxSessions`, `tmuxSocket`, `allowedOrigins` | 8, `kisterminal`, `[]` | as in [settings.md](settings.md#all-settings) |

Node ends requests after five minutes. For large uploads raise `server.requestTimeout`.

**From a container** the shells can run on the computer outside of it: `host: containerHost({ user: "anna" })`. The container needs
`privileged: true` and `pid: host`, the computer systemd, tmux, bash and python3. Such a container has all rights on the computer, so think about who can reach it.

## Client

```jsx
import { TerminalView } from "kisterminal-client";
import "kisterminal-client/style.css";

<TerminalView visible={tab === "terminal"} lang="en" onUnauthorized={showLogin} />
```

Put it into a flex column with a height. Hide it with `visible` instead of taking it out, then scrollback and focus survive.

| Prop | |
|---|---|
| `lang`, `baseUrl` | `"en"` or `"de"`; same as `basePath` |
| `onUnauthorized` | the server answered 401: show your login |
| `menuItems` | more entries in the "New" menu, which do something in your page |
| `extraTabs` | tabs that are no shells, for example a remote desktop |
| `popupUrl` | address of a page with `<TerminalPopup id={…} />`; adds the button for a window of its own |
| `maximize` | `false` takes away the button that fills the window |
| `minimizeTabs` | `true` adds a button to each tab that makes it small, not on touch devices |
| `ref` | `activate(id)`, `newSession(title, command, cwd)`, `showError(text)` |

Colours are CSS variables, `--kt-accent` and others at the top of [`style.css`](../packages/client/style.css).
On phones set your page to the height `var(--kt-viewport-height, 100dvh)`: the client keeps it up to date while the keyboard is open.
Put `minimum-scale=1` into the viewport `<meta>`, otherwise Safari may zoom out further and further when the phone is turned.
