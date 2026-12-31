<p align="center"><picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/media/logo-light.svg" />
  <img src="docs/media/logo.svg" width="460" alt="kisterminal" />
</picture></p>

**The terminal of your own computer, in any browser. It keeps running when the browser does not.** Start Claude Code or
a long job at your desk, close the laptop, and carry on with the tablet or the phone, right where it was.

[![A command is started on the laptop, the laptop is closed, and the phone shows how it goes on](docs/media/film.webp)](docs/media/film.mp4)

<sub>The real interface with a played computer behind it, the same as in the [demo](https://manusoftai.github.io/kisterminal/). Click for the version with sound.</sub>

**[Try the demo](https://manusoftai.github.io/kisterminal/)**: nothing to install, nothing leaves the page.

## Why another one

Terminals in the browser exist. This one was made for two things they are bad at: **coding agents** and **touch screens**.

- **It keeps running.** Every shell lives in tmux on your computer. Closed tab, lost Wi-Fi, an update of kisterminal: you
  only stop watching. Come back from any device, or from several at once.
- **Copy buttons on the code of Claude Code.** On the screen long commands are cut or wrapped, and copying them by hand
  breaks them. The button takes the original text.
- **Made for fingers.** Swipe to scroll, tap a link to open it, and a row with the keys a screen keyboard lacks: Esc, Tab,
  Ctrl, arrows. The page follows the keyboard when it slides in.
- **Files in both directions.** Drop a screenshot on the terminal and its path is typed for you. Fetch results from
  `~/exchange` on the phone.
- **Copy and paste over plain `http://`**, where browsers normally refuse it.
- **Your own menu.** Claude Code, Codex, Gemini CLI, OpenCode, `ssh` to another machine: every entry is one line in a
  [text file](docs/settings.md#the-new-menu).
- English and German, one password, no account, no cloud, no telemetry.

| | |
|---|---|
| ![Answer of an agent with copy buttons on both commands](docs/media/desktop.webp) | ![The same on a phone, with the row of keys](docs/media/phone.webp) |

## Before you start: whoever logs in has a shell

With the password somebody can do everything on your computer that you can do. So:

- Use it at home or through a VPN such as WireGuard or Tailscale. **Do not make the port reachable from the internet.**
- It speaks plain HTTP. In a network you share with strangers, [put HTTPS in front](docs/settings.md#https-and-the-way-home).
- Take a long password. Without an answer the installer makes one up, and only this computer can open the page.

More about it in [SECURITY.md](SECURITY.md).

## Install

```
curl -fsSL https://raw.githubusercontent.com/ManusoftAI/kisterminal/main/install.sh | bash
```

For Linux and Mac, without sudo, everything ends up in `~/kisterminal`. It asks who may open the page and for a password, and starts
kisterminal together with the computer. Then open the address it shows. On a phone, "Add to Home Screen" gives you an icon.

It needs git, curl, python3 and tmux 3.2 or newer, on Linux also make and g++; if something is missing, it tells you the command.
Node.js 22 is loaded into the folder if you have none.

| System | State |
|---|---|
| Ubuntu 22.04 and 24.04, Debian 12 and 13 | installation and all tests run there |
| Other Linux with systemd | should work, not tested |
| macOS | built for it, **not tested yet**: [tell us](https://github.com/ManusoftAI/kisterminal/issues) how it went |
| Windows | inside WSL, not tested |

Do you prefer to look first? `git clone https://github.com/ManusoftAI/kisterminal ~/kisterminal`, read [`install.sh`](install.sh),
then start it there. Without questions, for scripts and agents: `./install.sh --yes --listen 0.0.0.0`.

**Let your agent do it:** "Install https://github.com/ManusoftAI/kisterminal for me, start with its AGENTS.md."

| Afterwards | |
|---|---|
| `kisterminal status` | is everything there, does it run, where to open it |
| `kisterminal setup` | change an answer |
| `kisterminal password` | a new password, logs everybody out |
| `kisterminal logs`, `kisterminal restart` | watch the server, restart it; the shells keep running |
| `kisterminal update` | get the newest version |
| `kisterminal uninstall` | stop it and take it out of the autostart |

## Good to know

- **Which agents get copy buttons?** So far only Claude Code. Codex and all others run in here like in any terminal, without the
  buttons. An agent is [two small files](AGENTS.md#copy-buttons-for-another-agent), help is welcome.
- **What ends a shell?** `exit`, ✕ → End, and a restart of the computer. Nothing else.
- **Can I still use SSH?** Yes: `tmux -L kisterminal attach` shows the same shells. Or let kisterminal show
  [your own tmux sessions](docs/settings.md#all-settings).

## Read on

| | |
|---|---|
| [docs/using.md](docs/using.md) | tabs, keys, touch, files, copying |
| [docs/settings.md](docs/settings.md) | the menu, all settings, HTTPS, the way home |
| [docs/embed.md](docs/embed.md) | the terminal as a part of your own web app: a server package and a React component |
| [AGENTS.md](AGENTS.md) | for coding agents: install it, set it up, change it |
| [CONTRIBUTING.md](CONTRIBUTING.md) | bugs, ideas, pull requests |

From the same workshop: [Kiste](https://github.com/ManusoftAI/kiste), a small box you talk to, with the agent on your own computer behind it.

[MIT](LICENSE)
