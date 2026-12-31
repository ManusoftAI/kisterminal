// Plays stage.html and photographs it: film.mjs <part> <parts>, or film.mjs stills <seconds …>
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname } from "node:path";
import { chromium } from "playwright";

const FPS = 30;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  const file = path.startsWith("/demo/") ? path : `/film${path}`;
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
}).listen(0);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, colorScheme: "dark" });
page.on("pageerror", (e) => { console.error(e.message); process.exitCode = 1; });
await page.addInitScript({ path: "/film/clock.js" });
await page.goto(`http://localhost:${server.address().port}/stage.html`);
await page.evaluate(() => Promise.all([load("laptop"), document.fonts.load('500 20px "Montserrat Thin"'), document.fonts.load('20px "JetBrains Mono"')]));
const frames = Math.round((await page.evaluate("SECONDS")) * FPS);
const [mode, ...rest] = process.argv.slice(2);
const wanted = mode === "stills"
  ? new Map(rest.map((s) => [Math.round(+s * FPS), `still-${s}.png`]))
  : new Map([...Array(frames).keys()].slice(Math.floor((frames * +mode) / +rest[0]), Math.floor((frames * (+mode + 1)) / +rest[0])).map((f) => [f, `f${String(f).padStart(5, "0")}.png`]));
const end = Math.max(...wanted.keys());
for (let f = 0; f <= end; f++) {
  await page.evaluate((t) => to(t), f / FPS);
  if (wanted.has(f)) await page.screenshot({ path: `/out/${wanted.get(f)}` });
}
await browser.close();
server.close();
