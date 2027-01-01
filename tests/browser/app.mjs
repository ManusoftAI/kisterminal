// The real app in real browsers: log in, type, come back, phone, popup, log out.
// Started by run.sh, with a server for each browser.
import assert from "node:assert/strict";
import * as pw from "playwright";
import { DEVICES, noWebgl, PASSWORD, SHOTS, text, until } from "./common.mjs";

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
    if (await p.locator(".kt-tab-min").count()) throw new Error("tabs can be minimized without the setting");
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
await Promise.all(Object.entries(DEVICES).map(([name, device], i) => story(name, 5478 + i, device)));
