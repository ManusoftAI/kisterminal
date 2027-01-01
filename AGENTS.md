# For coding agents (and people in a hurry)

kisterminal shows the terminal of a computer in the browser. Every shell runs in tmux and survives the browser. TypeScript, React and plain Node.js,
few dependencies. Read this file first, it says where everything is.

- [Install it for somebody](#install-it-for-somebody), [Change its settings](#change-its-settings), [You run inside kisterminal](#you-run-inside-kisterminal)
- [Put it into another web app](#put-it-into-another-web-app)
- [How it works](#how-it-works), [Where to change what](#where-to-change-what), [Commands](#commands), [Rules](#rules), [Traps](#traps)

## Install it for somebody

1. Ask one thing first: **only this computer, or every device in the network?** Whoever logs in has a shell with the rights of this user. Never decide for "network"
   yourself, never forward a port to the internet, and advise against it if asked. For the way home: VPN, see [docs/settings.md](docs/settings.md#https-and-the-way-home).
2. As the normal user, not root:
   ```
   curl -fsSL https://raw.githubusercontent.com/ManusoftAI/kisterminal/main/install.sh | bash -s -- --yes
   ```
   For the network add `--listen 0.0.0.0`. If programs are missing, it ends and names the command; that one needs sudo, so let the user run it.
3. It prints the address and a made-up password **once**. Pass both on, do not write the password into a file. If they want their own:
   `kisterminal password` in their terminal, so that it does not end up in your conversation.
4. `~/.local/bin/kisterminal status` has to say `ok` everywhere; its exit code is 0 then.

## Change its settings

One JSON file, `~/.config/kisterminal/config.json`, every key explained in [docs/settings.md](docs/settings.md).

| The wish | Do |
|---|---|
| an entry in the "New" menu, for a project, an agent, an `ssh` | add it to `menu`, counts at once |
| reach it from the phone | `kisterminal setup --yes --listen 0.0.0.0`, tell them what that means |
| another port, folder, language, more shells, a button to minimize tabs | the key in `config.json`, then `kisterminal restart` |
| forgotten password | they run `kisterminal password` |
| something does not work | `kisterminal status`, then `kisterminal logs`, and [docs/using.md](docs/using.md#if-something-is-wrong) |

`secret.json` holds the hash of the password and the key for the logins: do not read, print or change it.

## You run inside kisterminal

Then `tmux display -p '#{socket_path}'` ends in `kisterminal`. Good to know:

- **Your user may sit at a phone.** Put commands and text to copy into fenced code blocks with a language: in Claude Code each gets a copy button.
- **Files for the user** go to `~/exchange`; they fetch them with the download button. What they upload is there, too.
- `kisterminal restart` and `update` are safe, your shell goes on. **Never** `tmux kill-server` or `pkill tmux`: that ends you and everything else that is open.

## Put it into another web app

[docs/embed.md](docs/embed.md): two packages, about ten lines on each side. `authorize` has to check a real login. `() => true` gives everybody who reaches the port a shell.

## How it works

```
browser ── TerminalView (packages/client) ──fetch, WebSocket──▶ createTerminal (packages/server) ──pty──▶ tmux ──▶ shell
              │  xterm.js, tabs, keys, dialogs                        │
              └─ CodeFrames ◀── the original text of the answers ─────┘ agents/claude.ts reads the transcript
```

- **The server holds no state.** tmux does. A WebSocket is one `tmux attach`; on connecting, the client gets the scrollback and then what comes.
- **Copy buttons** need two halves. The server finds the transcript that belongs to a tmux session and sends the answers with code. The client finds on
  the screen where each block is (`codeBlocks.ts`) and draws a frame above the terminal. If the assignment is not clear, there is no button.
- **Files** are read and written by a small Python program on the host (`exchange.ts`), which refuses links and everything outside of the folder.
- **`app/`** is the app around it: login, settings, autostart, command line. **`demo/`** is the same page with a played server.
- **`Host`** hides where the shells run: on this computer, or from a container on the computer outside of it.

## Where to change what

| | Where | Test |
|---|---|---|
| HTTP interface, access, origins | `packages/server/src/index.ts` | `packages/server/test` |
| sessions, tmux, WebSocket | `packages/server/src/terminal.ts`, `config/tmux.conf` | `packages/server/test` |
| upload and download | `packages/server/src/exchange.ts` | `packages/server/test` |
| tabs, bar, menus | `packages/client/src/TerminalView.tsx` | `tests/browser` |
| one terminal: connection, size, touch, row of keys | `TermPane.tsx`, `createTerm.ts` | `tests/browser/use.mjs` |
| what happens when a phone wakes up or the network changes | `check` in `TermPane.tsx` | `tests/browser/wake.mjs` |
| links | `links.ts` | `tests/browser/use.mjs` |
| frames and copy buttons | `codeBlocks.ts` (finding, without DOM), `CodeFrames.tsx` (drawing) | `packages/client/test` |
| what users read, a new language | `i18n.tsx`; the login: `app/web/src/Login.tsx` | the compiler finds what is missing |
| icons of the menu | `packages/client/src/launchers.tsx`, `packages/server/src/launchers.ts` | `packages/server/test` |
| login, settings, autostart, commands | `app/lib/`, `app/cli.mjs` | `app/test` |
| installation | `install.sh` | `tests/install.sh` |
| demo | `demo/src/shell.ts` (played shell), `backend.ts` (played server), `texts.ts` | `demo/test`, `tests/browser` |
| film and pictures | `docs/film/`, times are in `stage.html` | look at them: `docs/film/make.sh stills 13 21` |

### Copy buttons for another agent

`packages/server/src/agents/claude.ts` is the example, `index.ts` next to it explains the contract. The server half: which transcript belongs to
this tmux session, and which lines of it are answers with code. The client half, `packages/client/src/agents/`: how the program indents code, marks
answers and where its input box begins. Same `name` in both, then enter it in both `index.ts`. Compare with `tmux capture-pane -p`, with a real answer in a narrow
and a wide window, and add both to the tests.

## Commands

Only Docker is needed, no Node.js on the computer:

```
docker build -t kisterminal-dev . && docker run --rm --init kisterminal-dev npm test     all tests without a browser, 1 minute
tests/browser/run.sh [folder for pictures]                app and demo in Chrome, Firefox and Safari's engine, 5 minutes
tests/install.sh ubuntu:24.04 debian:12                   what is committed, installed like a new user does it
docs/film/make.sh                                         film and pictures, 5 minutes
./pack.sh <folder>                                        both packages as .tgz
```

With Node.js 22 or newer: `npm ci && npm run build && npm test`, and `npm run demo` builds the demo into `demo/dist`.

## Rules

- English in code, comments and documents. What users see exists in every language of `i18n.tsx`.
- **Nothing may weaken the access:** `authorize` before everything, the origin for every WebSocket, listening on 127.0.0.1 unless somebody chose otherwise.
- The packages know nothing about the app. Whatever only the app needs belongs in `app/`.
- Names of agents only in `agents/`, the menu and the texts.
- **In doubt no copy button.** One that copies the wrong text is worse.
- A fixed bug gets a test that fails without the fix.
- Few dependencies, short code. Comments say why, not what.
- No personal data in the repository: no real names, addresses, host names, also not in pictures and test data.

## Traps

- **Stopping the server must not end the shells:** `KillMode=process` and `OOMPolicy=continue` in the systemd unit, `AbandonProcessGroup` on a Mac.
- `tmux.conf` counts for the whole tmux server and is read when it starts. For one that runs: `tmux -L kisterminal source-file ~/.cache/kisterminal/tmux.conf`.
- Scrolling sends PageUp and PageDown with a modifier to tmux. Without `assume-paste-time 0` fast swipes arrive as pasted text.
- Over `http://` there is no `navigator.clipboard`. Test copying with an address other than `localhost`.
- **An open WebSocket may be dead.** iOS cuts it in the sleep and tells nobody: `readyState` stays OPEN and input vanishes. Requests can hang in the same way.
- Nothing above the terminal may appear and disappear in the layout: every change of height makes tmux redraw and lose the scroll position.
- Without `minimum-scale=1` in the viewport `<meta>` WebKit zooms out when the phone is turned, the page grows with it, and so on. Zooming in still works.
- On iOS a screen keyboard changes only the visual viewport, hence `--kt-viewport-height`.
- `oscLinkAt` in `links.ts` and the part for iPhone Mirroring in `createTerm.ts` use the insides of xterm.js, so its version is pinned.
- Nobody here has a Mac: `mac` in the GitHub tests is the only one that tries it, look at it after every push.
- A newer tmux may ask the terminal something new. `tests/browser` uses the tmux of the newest Alpine and notices; `docker pull node:22-alpine` first.
- `agents/claude.ts` reads files of Claude Code whose format is not documented. After an update of Claude Code look there first.
- In browser tests the WebGL renderer draws no text into the page. The tests switch it off to be able to read.
