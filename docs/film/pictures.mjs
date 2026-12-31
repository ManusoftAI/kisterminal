// The two pictures of the README, from the demo: desktop.png and phone.png. And banner.png, for shared links
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright";

const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png" };
const server = createServer((req, res) => {
  const path = req.url.split("?")[0].replace(/\/$/, "/index.html");
  const folder = /^\/(banner\.html|logo\.svg)$/.test(path) ? "/film" : "/demo";
  try {
    res.writeHead(200, { "Content-Type": TYPES[path.split(".").pop()] }).end(readFileSync(folder + path));
  } catch {
    res.end();
  }
}).listen(8111);
const browser = await chromium.launch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function picture(name, options) {
  const page = await (await browser.newContext({ deviceScaleFactor: 2, ...options })).newPage();
  // With a simulated high resolution Chrome tells WebGL the wrong size
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...a) { return /webgl/.test(type) ? null : real.call(this, type, ...a); };
  });
  await page.goto("http://localhost:8111/?lang=en");
  await page.addStyleTag({ content: "header { display: none !important; }" });
  await page.waitForSelector(".kt-tab.kt-active");
  await page.locator(".kt-new > .kt-btn").click();
  await page.locator(".kt-new-menu button").first().click();
  await sleep(1200);
  await page.locator(".kt-pane:visible textarea.xterm-helper-textarea").focus();
  await page.keyboard.type("A backup of the garden folder, please");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".kt-pane:visible .kt-code-copy");
  await sleep(1500);
  await page.screenshot({ path: `/out/${name}.png` });
}
async function banner() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await page.goto("http://localhost:8111/banner.html");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "/out/banner.png" });
}
await Promise.all([
  banner(),
  picture("desktop", { viewport: { width: 1000, height: 620 } }),
  picture("phone", { viewport: { width: 400, height: 620 }, hasTouch: true, isMobile: true }),
]);
await browser.close();
server.close();
