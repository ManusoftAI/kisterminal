# Settings

`kisterminal setup` asks the important questions. Everything is in **`~/.config/kisterminal/config.json`**, made for editing by hand or by your agent.
After a change: `kisterminal restart`. The menu counts at once. `secret.json` next to it holds the password, not in plain text; only `kisterminal password` changes it.

## The "New" menu

```json
{
  "menu": [
    { "label": "Claude Code", "command": "claude", "icon": "sparkles" },
    { "label": "Garden project", "command": "claude --continue", "cwd": "~/garden", "icon": "folder" },
    { "label": "Codex", "command": "codex", "icon": "bot" },
    { "label": "NAS", "command": "ssh nas", "icon": "server", "tooltip": "The box in the cellar" },
    { "label": "Shell", "icon": "terminal" }
  ]
}
```

Each entry opens a login shell in `cwd` (the home folder if missing) and types `command` into it. When the command ends, the shell is still
there. Without `command` it is just a shell. Icons: `sparkles`, `terminal`, `bot`, `code`, `server`, `shield`, `database`, `wrench`, `folder`.
A broken entry is left out and mentioned in `kisterminal logs`.

The first setup finds Claude Code, Codex, Gemini CLI and OpenCode by itself.

## All settings

| | Default | |
|---|---|---|
| `listen` | `"127.0.0.1"` | who can reach the page: `"127.0.0.1"` only this computer, `"0.0.0.0"` every device in the network, or one address of the computer |
| `port` | `5478` | "KIST" on the keypad of a phone |
| `language` | `"auto"` | `"en"`, `"de"`, or the language of the browser |
| `menu` | what setup found | see above |
| `exchangeDir` | `"exchange"` | folder for files, inside the home folder |
| `maxSessions` | `8` | how many shells may be open |
| `minimizeTabs` | `false` | `true` adds a button to each tab that makes it small, see [Using it](using.md#tabs-and-sessions). Not on touch devices. |
| `tmuxSocket` | `"kisterminal"` | the tmux server for the shells. `null` takes your normal one: sessions you start over SSH show up here too, but tmux then also gets the settings of kisterminal, without status bar and prefix key |
| `allowedOrigins` | `[]` | for a proxy that changes the host name, see below |

Another folder for the settings: the environment variable `KISTERMINAL_CONFIG`.

## HTTPS and the way home

kisterminal speaks plain HTTP. That is fine on the computer itself and through a VPN, and acceptable at home if you trust everybody in the network.

**Tailscale** gives you both, HTTPS and the way home. Leave `listen` at `127.0.0.1` and run once:

```
tailscale serve --bg 5478
```

**WireGuard**, for example in your router: `listen` is `0.0.0.0`, on the way open the same address as at home.

**A proxy of your own** has to pass on WebSockets and the host name. For Caddy that is all:

```
terminal.home.example {
  reverse_proxy 127.0.0.1:5478
}
```

For nginx:

```
location / {
  proxy_pass http://127.0.0.1:5478;
  proxy_http_version 1.1;
  proxy_set_header Host $http_host;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_read_timeout 1d;
  client_max_body_size 0;
}
```

If the terminal says "Connection lost" behind a proxy although the page opens, the host name does not get through. Either fix that or enter the address of
the page: `"allowedOrigins": ["https://terminal.home.example"]`.
Behind a proxy all visitors share one address, so eight wrong passwords lock the login for everybody for 15 minutes.

Please do not publish it on the internet, not even with HTTPS. One password is all that stands between a stranger and your shell.
