/**
 * Two files in ~/.config/kisterminal:
 *   config.json  settings, meant to be edited by hand (or by an agent)
 *   secret.json  password hash and signing key, only for this program
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** "KIST" on the keypad of a phone */
export const PORT = 5478;

export const DEFAULTS = {
  /** 127.0.0.1 = only this computer, 0.0.0.0 = everything in the network */
  listen: "127.0.0.1",
  port: PORT,
  /** "auto" = language of the browser, or "en", "de" */
  language: "auto",
  /** Folder in the home folder for uploads and downloads */
  exchangeDir: "exchange",
  /** null = the user's normal tmux server, sessions from SSH show up too */
  tmuxSocket: "kisterminal",
  maxSessions: 8,
  /** A button on each tab that makes it small, not on touch devices */
  minimizeTabs: false,
  /** Addresses of a proxy that does not pass on the Host header */
  allowedOrigins: [],
};

export const folder = () =>
  process.env.KISTERMINAL_CONFIG || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "kisterminal");
export const configFile = () => join(folder(), "config.json");
export const secretFile = () => join(folder(), "secret.json");

function write(file, value) {
  mkdirSync(folder(), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** Only what is in the file, without the defaults. */
export function readRaw() {
  if (!existsSync(configFile())) return {};
  let raw;
  try {
    raw = JSON.parse(readFileSync(configFile(), "utf8"));
  } catch (e) {
    throw new Error(`${configFile()} is not valid JSON: ${e.message}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${configFile()} has to be an object: { … }`);
  return raw;
}

export function readConfig() {
  const c = { ...DEFAULTS, ...readRaw() };
  const wrong = (what) => {
    throw new Error(`${configFile()}: ${what}`);
  };
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) wrong('"port" has to be a number from 1 to 65535');
  if (typeof c.listen !== "string" || !c.listen) wrong('"listen" has to be an address like "127.0.0.1"');
  if (!["auto", "en", "de"].includes(c.language)) wrong('"language" has to be "auto", "en" or "de"');
  if (!Number.isInteger(c.maxSessions) || c.maxSessions < 1) wrong('"maxSessions" has to be a number');
  if (typeof c.minimizeTabs !== "boolean") wrong('"minimizeTabs" has to be true or false');
  if (!Array.isArray(c.allowedOrigins)) wrong('"allowedOrigins" has to be a list');
  return c;
}

export const writeConfig = (changes) => write(configFile(), { ...readRaw(), ...changes });
export const writeSecret = (secret) => write(secretFile(), secret);

let cached = { stamp: "", secret: null };
/** Read again whenever the file has changed: a new password counts at once. null = none set yet. */
export function readSecret() {
  let st;
  try {
    st = statSync(secretFile());
  } catch {
    return null;
  }
  const stamp = `${st.ino}:${st.mtimeMs}:${st.size}`;
  if (stamp !== cached.stamp) cached = { stamp, secret: JSON.parse(readFileSync(secretFile(), "utf8")) };
  return cached.secret;
}
