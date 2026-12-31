// The real app in real browsers: log in, type, come back, phone, popup, log out.
// Started by run.sh, with a server for each browser.
import assert from "node:assert/strict";
import * as pw from "playwright";

const { PASSWORD, SHOTS } = process.env;
const text = (p) => p.evaluate(() => [...document.querySelectorAll(".xterm-rows > div")].filter((r) => r.offsetParent).map((r) => r.textContent).join("\n"));
const until = async (what, fn, ms = 45000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return;
  throw new Error(`waited in vain: ${what}`);
};
// Without WebGL the rows are text in the page and can be read
const noWebgl = () => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) { return /webgl/.test(type) ? null : real.call(this, type, ...a); };
};

async function story(name, port, device) {
  const url = `http://localhost:${port}`;
  const [kind] = name.split("-");
  const browser = await pw[kind].launch();
  const context = await browser.newContext({ locale: "en-US", ...device });
  await context.addInitScript(noWebgl);
  const p = await context.newPage();
  p.setDefaultTimeout(45000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const press = (l) => (device.hasTouch ? l.tap() : l.click());
  try {
    await p.goto(url);
    const enter = async (password) => {
      await p.fill("input[type=password]", password);
      await p.locator("form button:enabled").waitFor();
      await p.keyboard.press("Enter");
      await p.locator("form button:disabled").waitFor({ timeout: 1000 }).catch(() => {}); // may be over already
      await p.locator("form button:enabled, .kt-new").first().waitFor();
    };
    await enter("wrong");
    await until("a refusal", async () => (await p.locator("[role=alert]").innerText()).trim());
    await enter(PASSWORD);
    await p.waitForSelector(".kt-new");
    if (SHOTS) await p.locator(".kt-start").waitFor().then(() => p.screenshot({ path: `${SHOTS}/${name}-start.png` }));
    await press(p.locator(".kt-start button", { hasText: "Shell" }));
    await p.waitForSelector(".kt-tab.kt-active");
    await until("a prompt", async () => /[$#>%]/.test(await text(p)));
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `page is ${wide}px wider than the screen`);
    await press(p.locator(".kt-new > .kt-btn"));
    await press(p.locator(".kt-new-menu button", { hasText: "Shell" }));
    await until("a new tab", async () => (await p.locator(".kt-tab").count()) === 2);
    await until("a prompt", async () => /[$#>%]/.test(await text(p)));
    await p.locator(".kt-pane:visible textarea.xterm-helper-textarea").focus();
    await p.keyboard.type(`echo ${name}-$((40+2))`);
    await p.keyboard.press("Enter");
    await until("the answer of the shell", async () => (await text(p)).includes(`${name}-42`));
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` });

    await p.reload();
    await p.waitForSelector(".kt-tab.kt-active");
    await until("the shell is still there", async () => {
      for (const tab of await p.locator(".kt-tab").all()) {
        if ((await text(p)).includes(`${name}-42`)) return true;
        await press(tab.locator("span, button").first());
      }
      return false;
    });
    if (!device.hasTouch) {
      const tab = await p.locator(".kt-tab.kt-active").innerText();
      const popup = await context.newPage();
      await popup.goto(`${url}/?term=${encodeURIComponent(tab.trim().split("\n")[0])}`);
      await until("the popup", async () => (await text(popup)).includes(`${name}-42`));
      await popup.close();
    }
    await press(p.locator(".kt-new > .kt-btn"));
    await press(p.locator(".kt-new-menu button", { hasText: "Log out" }));
    await p.waitForSelector("input[type=password]");
    assert.equal(await p.evaluate(() => fetch("/api/term/sessions").then((r) => r.status)), 401);
    assert.deepEqual(errors, []);
    console.log(`ok ${name}`);
  } catch (e) {
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}-failed.png` }).catch(() => {});
    console.log(`not ok ${name}: ${e.message.split("\n")[0]} ${errors.join(" | ")}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
const D = pw.devices;
await Promise.all([
  story("chromium-desktop", 5478, { viewport: { width: 1200, height: 750 } }),
  story("firefox-desktop", 5479, { viewport: { width: 1200, height: 750 } }),
  story("webkit-iphone", 5480, D["iPhone 13"]),
  story("chromium-pixel", 5481, D["Pixel 7"]),
]);
