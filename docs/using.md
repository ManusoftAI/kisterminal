# Using it

## Tabs and sessions

Every tab is a session, a shell that runs on your computer in tmux. What you see is only a window onto it.

| | |
|---|---|
| **New** | opens a shell, or a shell with a command typed into it. The entries are [yours](settings.md#the-new-menu). |
| Close the browser, lose the connection | the session goes on, the page connects again by itself |
| **–** on the tab, if [`minimizeTabs`](settings.md#all-settings) is on | minimizes the terminal: its tab shrinks to the last characters of the name, the one used before comes up, and the shell goes on in the background. A click brings it back. Other devices keep showing it. |
| **✕ → Detach** | the same, but for every device that shows the session |
| **✕ → End**, or `exit` | really ends it, with everything that runs in it |
| Open it on a second device | both show the same and both can type. The size follows the one used last. |

A restart of the computer ends all sessions. Up to 8 can be open, see [`maxSessions`](settings.md#all-settings).

On a computer, the arrow button in the bar opens the session in a window of its own, without tabs and bars. The last button is the real full screen; Esc leaves it.

## Copy and paste

- **Copy:** select with the mouse, then Ctrl+Shift+C, on a Mac Cmd+C. If a program uses the mouse itself, as Claude Code does, hold Shift
  while you drag, on a Mac ⌥.
- **Paste:** Ctrl+Shift+V, on a Mac Cmd+V. Ctrl+C and Ctrl+V alone belong to the shell. Several lines arrive in one piece and are not run line by line.
- **Over `http://`** browsers do not let a page read the clipboard. If a paste button cannot, a small field opens: paste there, it goes straight on.

**Code of Claude Code** gets a frame and a **Copy** button. The button copies the original from the transcript that Claude Code writes, not what is on the
screen. That is why it is complete, even if the line is cut with "…" or half of the block is scrolled away. If two different blocks look the same on the screen, there is no
button: better none than one that copies the wrong text. The buttons disappear when Claude Code ends.

**Shift+Enter** makes a new line in Claude Code without sending.

## Phone and tablet

- **Swipe** scrolls back, also inside Claude Code. **Tap** on a link opens it.
- **The row of keys** can be moved sideways: ⏎, esc, tab, ⇧tab, ctrl, ^C, arrows, ⏎↓ (a new line without sending), paste, file, get, copy.
- **ctrl** stays down for one key: tap ctrl, then C.
- **As an app:** share → Add to Home Screen. Then the bars of the browser are gone.

## Files

Uploads and downloads use one folder on your computer, `~/exchange`, and nothing outside of it.

- **To the computer:** the paper clip, or drop a file on the terminal. The path is typed into the shell, so you
  can go on with "have a look at" and send it.
- **From the computer:** the arrow button lists the folder, newest first. The eye shows pictures and PDFs right in the browser.
  The button at the end of a folder gets all of it as one ZIP. Tell your agent: "put the result into ~/exchange".

Files with a dot at the start are hidden, links to other places are refused. Both are not in the ZIP either.

## If something is wrong

`kisterminal status` checks everything and says what to do. `kisterminal logs` shows what the server is doing.

| | |
|---|---|
| The phone cannot open the page | `kisterminal setup` → "every device in my network". Then a firewall may be in the way, port 5478. |
| "Too many attempts" | 8 wrong passwords, wait 15 minutes. `kisterminal password` sets a new one, `kisterminal restart` also ends the wait. |
| `claude: command not found`, but it works over SSH | the shells are login shells: the PATH has to be set in `~/.profile` or `~/.bash_profile`, on a Mac `~/.zprofile` |
| The copy buttons are gone after an update of Claude Code | it draws code in another way now. Please [open an issue](https://github.com/ManusoftAI/kisterminal/issues) with its version. |
