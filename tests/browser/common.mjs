// What the stories about the app share.
import * as pw from "playwright";

export const { PASSWORD, SHOTS } = process.env;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** What the visible terminal shows. */
export const text = (p) => p.evaluate(() => [...document.querySelectorAll(".xterm-rows > div")].filter((r) => r.offsetParent).map((r) => r.textContent).join("\n"));
export const until = async (what, fn, ms = 45000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return;
  throw new Error(`waited in vain: ${what}`);
};
// Without WebGL the rows are text in the page and can be read
export const noWebgl = () => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) { return /webgl/.test(type) ? null : real.call(this, type, ...a); };
};
export const DEVICES = {
  "chromium-desktop": { viewport: { width: 1200, height: 750 } },
  "firefox-desktop": { viewport: { width: 1200, height: 750 } },
  "webkit-iphone": pw.devices["iPhone 13"],
  "chromium-pixel": pw.devices["Pixel 7"],
};

/** Logs in, opens a shell and tells the story. `s` has what every story needs. */
export async function tell(group, name, port, story) {
  const device = DEVICES[name];
  const browser = await pw[name.split("-")[0]].launch();
  const context = await browser.newContext({ locale: "en-US", ...device });
  await context.addInitScript(noWebgl);
  const p = await context.newPage();
  p.setDefaultTimeout(45000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const press = (l) => (device.hasTouch ? l.tap() : l.click());
  const focus = () => p.locator(".kt-pane:visible textarea.xterm-helper-textarea").focus();
  const s = {
    p, context, press, focus, touch: !!device.hasTouch,
    see: (words, ms) => until(words, async () => (await text(p)).includes(words), ms),
    run: async (line) => {
      await focus();
      await p.keyboard.type(line);
      await p.keyboard.press("Enter");
    },
    shell: async () => {
      const n = await p.locator(".kt-tab").count();
      await press(p.locator(".kt-new > .kt-btn"));
      await press(p.locator(".kt-new-menu button", { hasText: "Shell" }));
      await until("a new tab", async () => (await p.locator(".kt-tab").count()) === n + 1);
      await until("a prompt", async () => /[$#>%]/.test(await text(p)));
    },
    /** Scrolls up by about that many pixels, with a finger or the wheel. */
    scrollUp: async (px) => {
      if (!device.hasTouch) {
        const box = await p.locator(".kt-host:visible").boundingBox();
        await p.mouse.move(box.x + 200, box.y + 200);
        for (let i = 0; i < 5; i++) await p.mouse.wheel(0, -px / 5);
        return;
      }
      await p.evaluate((px) => {
        const el = [...document.querySelectorAll(".kt-inner")].find((e) => e.offsetParent);
        const fire = (type, y) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: y === null ? [] : [{ clientX: 100, clientY: y }] }));
        fire("touchstart", 200);
        for (let i = 1; i <= 10; i++) fire("touchmove", 200 + (px / 10) * i);
        fire("touchend", null);
      }, px);
    },
  };
  let step = "log in";
  try {
    await p.goto(`http://localhost:${port}`);
    await p.fill("input[type=password]", PASSWORD);
    await press(p.locator("form button:enabled"));
    await p.waitForSelector(".kt-new");
    await s.shell();
    await story(s, (what) => (step = what));
    if (errors.length) throw new Error("errors in the page");
    console.log(`ok ${group} ${name}`);
  } catch (e) {
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/${group}-${name}-failed.png` }).catch(() => {});
    console.log(`not ok ${group} ${name}, ${step}: ${e.message.split("\n")[0]} ${errors.join(" | ")}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
