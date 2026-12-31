// The demo as it is published, from demo/dist: agent, copy button, cut connection, download.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname } from "node:path";
import * as pw from "playwright";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const server = createServer((req, res) => {
  const file = "/demo" + req.url.split("?")[0].replace(/\/$/, "/index.html");
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] }).end(readFileSync(file));
}).listen(8111);
const { SHOTS } = process.env;

async function story(name, device, lang) {
  const browser = await pw[name.split("-")[0]].launch();
  const p = await (await browser.newContext(device)).newPage();
  p.setDefaultTimeout(15000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const press = (l) => (device.hasTouch ? l.tap() : l.click());
  const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/demo-${name}-${n}.png` });
  const type = async (words) => {
    await p.locator(".kt-pane:visible textarea.xterm-helper-textarea").focus();
    await p.keyboard.type(words);
    await p.keyboard.press("Enter");
  };
  try {
    await p.goto(`http://localhost:8111/?lang=${lang}`);
    await p.waitForSelector(".kt-tab.kt-active");
    await press(p.locator(".kt-new > .kt-btn"));
    await press(p.locator(".kt-new-menu button").first());
    await p.waitForFunction(() => document.querySelectorAll(".kt-tab").length === 2);
    await new Promise((r) => setTimeout(r, 1000)); // until the new tab is connected; WebGL draws no text to wait for
    await type("backup");
    await p.waitForSelector(".kt-pane:visible .kt-code-copy");
    // Browsers without a real clipboard in tests: listen to what the page wants to copy
    await p.evaluate(() => {
      window.copied = [];
      const real = navigator.clipboard?.writeText.bind(navigator.clipboard);
      if (real) navigator.clipboard.writeText = (t) => (window.copied.push(t), real(t));
      document.addEventListener("copy", () => window.copied.push(document.activeElement?.value), true);
    });
    await press(p.locator(".kt-pane:visible .kt-code-copy").first());
    await p.waitForFunction(() => window.copied.length);
    assert.match((await p.evaluate(() => window.copied))[0], /^docker run .* -C \/data \.$/);
    await shot("agent");
    await press(p.locator(".kt-new > .kt-btn"));
    await press(p.locator(".kt-new-menu button", { hasText: lang === "de" ? "kappen" : "Cut" }));
    await p.waitForSelector(".kt-pane:visible .kt-status");
    await shot("cut");
    await p.waitForSelector(".kt-pane:visible .kt-status", { state: "detached", timeout: 20000 });
    await press(p.locator(".kt-bar .kt-icon").nth(1));
    await p.waitForSelector(".kt-dl-row");
    if (!device.hasTouch) {
      const [file] = await Promise.all([p.waitForEvent("download"), p.locator(".kt-dl-row", { hasText: "garden.py" }).locator(".kt-btn").last().click()]);
      assert.equal(file.suggestedFilename(), "garden.py");
    }
    assert.deepEqual(errors, []);
    console.log(`ok demo ${name}`);
  } catch (e) {
    await shot("failed");
    console.log(`not ok demo ${name}: ${e.message.split("\n")[0]} ${errors.join(" | ")}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
await Promise.all([
  story("chromium-desktop", { viewport: { width: 1100, height: 640 }, permissions: ["clipboard-read", "clipboard-write"] }, "en"),
  story("webkit-iphone", pw.devices["iPhone 13"], "de"),
]);
server.close();
