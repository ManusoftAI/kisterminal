/**
 * One password, no user names. Whoever logs in gets a signed cookie; there is no
 * list of sessions on the server, so a restart logs nobody out. The key contains
 * the password hash: a new password logs everybody out.
 */
import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;
const MAX_FAILURES = 8;
const WINDOW = 15 * 60 * 1000;
/** Checking a password takes 64 MB on purpose, so never many at once. */
const MAX_PARALLEL = 2;
export const MIN_LENGTH = 8;

const derive = (password, salt) =>
  promisify(scrypt)(password.normalize("NFKC"), Buffer.from(salt, "base64"), 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 });

export async function newSecret(password) {
  if (password.length < MIN_LENGTH) throw new Error(`The password needs at least ${MIN_LENGTH} characters`);
  const salt = randomBytes(16).toString("base64");
  return { salt, hash: (await derive(password, salt)).toString("base64"), key: randomBytes(32).toString("base64") };
}

export async function checkPassword(password, secret) {
  return timingSafeEqual(await derive(password, secret.salt), Buffer.from(secret.hash, "base64"));
}

/** Without letters and digits that look alike; 12 of 31 are 59 bits. */
export function randomPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  while (out.length < 12) {
    const n = randomBytes(1)[0];
    if (n < 248) out += abc[n % abc.length];
  }
  return out.replace(/(.{4})(?=.)/g, "$1-");
}

const sign = (secret, expires) =>
  createHmac("sha256", Buffer.from(secret.key + secret.hash, "base64")).update(String(expires)).digest("base64url");

const equal = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** `getSecret` is asked every time. `port` is part of the name: cookies are shared by all ports of a host. */
export function createLogin({ getSecret, port }) {
  const name = `kisterminal-${port}`;
  const failures = new Map();
  let running = 0;

  const expiry = (req) => {
    const secret = getSecret();
    const value = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
    const [, expires, mac] = /^(\d{1,16})\.([\w-]{43})$/.exec(value ?? "") ?? [];
    if (!secret || !mac || !equal(mac, sign(secret, expires)) || Number(expires) < Date.now()) return 0;
    return Number(expires);
  };

  const setCookie = (req, res, value, seconds) => {
    // Only a proxy in front can speak https
    const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    res.setHeader("Set-Cookie", `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`);
  };
  const giveCookie = (req, res) => {
    const expires = Date.now() + DAYS * DAY;
    setCookie(req, res, `${expires}.${sign(getSecret(), expires)}`, (DAYS * DAY) / 1000);
  };

  const recent = (ip) => {
    const list = (failures.get(ip) ?? []).filter((t) => t > Date.now() - WINDOW);
    if (list.length) failures.set(ip, list);
    else failures.delete(ip);
    return list;
  };

  return {
    isLoggedIn: (req) => expiry(req) > 0,

    /** Somebody who comes back regularly never has to log in again. */
    renew(req, res) {
      const until = expiry(req);
      if (until && until - Date.now() < (DAYS / 2) * DAY) giveCookie(req, res);
    },

    /** Returns an HTTP status: 200, 401 wrong, 429 too many attempts. */
    async login(req, res, password) {
      const ip = req.socket.remoteAddress ?? "?";
      if (failures.size > 10_000) failures.clear();
      if (recent(ip).length >= MAX_FAILURES || running >= MAX_PARALLEL) return 429;
      const secret = getSecret();
      if (!secret || typeof password !== "string" || password.length > 1000) return 401;
      // Counted before the check, otherwise parallel attempts would slip through
      const at = Date.now();
      failures.set(ip, [...recent(ip), at]);
      running++;
      try {
        if (!(await checkPassword(password, secret))) return 401;
      } finally {
        running--;
      }
      failures.delete(ip);
      giveCookie(req, res);
      return 200;
    },

    logout: (req, res) => setCookie(req, res, "", 0),
  };
}
