# Security

Found a hole? Please do not open an issue. Report it with **Security → Report a vulnerability** on GitHub.

## What protects you, and what does not

- **The password is the key to everything.** Whoever has it has a shell with your rights: all your files, your SSH keys, your agents.
  It is stored as a hash (scrypt). `kisterminal password` changes it and logs out every device.
- **Guessing is slowed down:** 8 wrong attempts per address, then 15 minutes of waiting. That makes a long password safe, not a short one.
- **A login lasts 90 days** on a device, in a cookie. A lost phone: change the password.
- **No encryption of its own.** It speaks plain HTTP, so others in the same network can listen in, password included. At home that may be
  fine, elsewhere use a VPN or [HTTPS](docs/settings.md#https-and-the-way-home).
- **Not made for the internet.** There is no second factor and no list of who logged in from where. Do not forward the port.
- **By default only this computer** can open the page. The installer asks before it opens it to the network.
- **Other websites** cannot use your login: requests and WebSockets from a foreign origin are refused.
- **Everybody on the same computer** can reach the port, but needs the password as well.
- **The exchange folder:** uploads and downloads stay inside `~/exchange`, links out of it are refused. This is against mistakes; who is logged in has a shell anyway.
- **Copy buttons** read the transcripts of Claude Code in `~/.claude` and send the answers with code to your browser, nowhere else.

There is no telemetry. The only connections to the outside are the ones you start: installing and updating from GitHub, npm and nodejs.org.
