// Everything else one can do with the app, in all browsers: paste, files, links, the row of keys, tabs, sizes.
import assert from "node:assert/strict";
import { DEVICES, SHOTS, sleep, tell, text, until } from "./common.mjs";

await Promise.all(Object.keys(DEVICES).map((name, i) =>
  tell("use", name, 5486 + i, async ({ p, context, press, focus, touch, run, see, shell, scrollUp }, step) => {
    const active = () => p.locator(".kt-tab.kt-active").innerText().then((x) => x.trim().split("\n")[0]);
    const menu = async (tab, button) => {
      await press(tab.locator(".kt-tab-x"));
      await press(p.locator(".kt-modal button", { hasText: button }));
    };

    step("scroll up and down");
    await run("clear; seq 1 300; echo end-$((40+2))");
    await see("end-42");
    await scrollUp(400);
    await until("older lines", async () => !(await text(p)).includes("end-42"));
    await scrollUp(-1500);
    await see("end-42");

    step("scroll inside a program that wants the mouse");
    await run("clear; printf '\\033[?1000h\\033[?1006h'; timeout 20 cat -v | grep -o --line-buffered '<6[45];' | head -1; printf '\\033[?1000l\\033[?1006l'; echo over-$((40+2))");
    await sleep(1000);
    await scrollUp(300);
    await focus();
    await p.keyboard.press("Enter");
    await see("<64;");
    await see("over-42", 30000);

    step("paste several lines, nothing may run");
    await run("bash --norc"); // the plain sh of the image does not know pasting
    await run("clear");
    await focus();
    await p.evaluate(() => {
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "clipboardData", { value: { getData: () => "echo one-$((40+2))\necho two-$((40+2))" } });
      document.activeElement.dispatchEvent(e);
    });
    await see("echo two-");
    await sleep(500);
    assert.ok(!/(one|two)-42/.test(await text(p)), "pasted lines ran by themselves");
    await p.keyboard.press("Enter");
    await see("two-42");
    await run("exit");

    if (!touch) {
      step("paste with the keys, also over http");
      await run("clear");
      await p.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }); // as with any address but localhost
        const field = document.body.appendChild(document.createElement("textarea"));
        field.value = "echo keys-$((40+2))";
        field.select();
        document.execCommand("copy");
        field.remove();
      });
      await focus();
      await p.keyboard.press("Control+Shift+V");
      await see("echo keys-");
      await sleep(500);
      assert.equal(await p.locator(".kt-modal:visible").count(), 0, "no field asks for it");
      assert.equal((await text(p)).split("echo keys-").length, 2, "only once");
      await p.keyboard.press("Enter");
      await see("keys-42");
    }

    step("upload");
    await run("clear");
    await p.locator(".kt-pane:visible input[type=file]").setInputFiles([
      { name: "Grüße an Anna.txt", mimeType: "text/plain", buffer: Buffer.from("hello-from-upload\n") },
      { name: `${name}.txt`, mimeType: "text/plain", buffer: Buffer.from("second\n") },
    ]);
    await until("both paths", async () => /exchange\/Grüße_an_Anna\S*\.txt \S*exchange\/\S+\.txt/.test((await text(p)).replace(/\n/g, "")));
    await focus();
    await p.keyboard.press("Home");
    await p.keyboard.type("cat ");
    await p.keyboard.press("Enter");
    await see("hello-from-upload");

    step("download");
    await press(p.locator(".kt-bar button[title^='Download']"));
    await p.locator(".kt-dl-row", { hasText: `${name}.txt` }).waitFor();
    const files = await p.evaluate((name) => fetch(`/api/term/download?path=${name}.txt`).then((r) => r.text()), name);
    assert.equal(files, "second\n");
    if (!touch) {
      const [file] = await Promise.all([p.waitForEvent("download"), p.locator(".kt-dl-row", { hasText: `${name}.txt` }).locator(".kt-btn").last().click()]);
      assert.equal(file.suggestedFilename(), `${name}.txt`);
    }
    await press(p.locator(".kt-dl-modal button", { hasText: "Close" }));

    step("a whole folder");
    await run(`mkdir -p ~/exchange/site-${name}/de; echo hi > ~/exchange/site-${name}/de/index.html`);
    await press(p.locator(".kt-bar button[title^='Download']"));
    const folder = p.locator(".kt-dl-row", { hasText: `site-${name}` });
    await folder.waitFor();
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/use-${name}-folder.png` });
    if (!touch) {
      const [zip] = await Promise.all([p.waitForEvent("download"), folder.locator(".kt-btn").click()]);
      assert.equal(zip.suggestedFilename(), `site-${name}.zip`);
    }
    await press(folder.locator("button"));
    await p.locator(".kt-dl-row", { hasText: "de" }).first().waitFor();
    await press(p.locator(".kt-dl-modal button", { hasText: "Close" }));

    step("link, also when it goes over the edge");
    await p.evaluate(() => (window.open = (url) => ((window.opened ??= []).push(url), null)));
    const link = `https://example.invalid/${"way/".repeat(touch ? 20 : 45)}end`;
    await run(`clear; echo ${link}`);
    const spot = () => p.evaluate(() => {
      const row = [...document.querySelectorAll(".xterm-rows > div")].filter((r) => r.offsetParent).find((r) => r.textContent.startsWith("https://example"));
      const box = row?.getBoundingClientRect();
      return box && { x: box.x + 60, y: box.y + box.height * 1.5 }; // in the second line of the address
    });
    await until("the address", spot);
    await sleep(500);
    const { x, y } = await spot();
    if (touch) await p.touchscreen.tap(x, y);
    else {
      await p.mouse.move(x - 5, y);
      await p.mouse.move(x, y);
      await sleep(300);
      await p.mouse.click(x, y);
    }
    await until("the link opens", () => p.evaluate(() => window.opened?.length));
    await sleep(500);
    assert.deepEqual(await p.evaluate(() => window.opened), [link]);

    step("size follows the window");
    const size = p.viewportSize();
    await run("clear; stty size");
    await until("a size", async () => /^\d+ \d+\s*$/m.test(await text(p)));
    const was = /^(\d+) (\d+)\s*$/m.exec(await text(p))[0].trim();
    await p.setViewportSize({ width: size.height, height: size.width });
    await sleep(1000);
    await run("clear; echo; stty size");
    await until("another size", async () => { const m = /^(\d+) (\d+)\s*$/m.exec(await text(p)); return m && m[0].trim() !== was; });
    await p.setViewportSize(size);
    await sleep(1000);
    assert.equal(await p.evaluate(() => innerWidth), size.width, "the page zoomed out");

    if (touch) {
      step("row of keys");
      const key = (label) => press(p.locator(".kt-pane:visible .kt-key", { hasText: new RegExp(`^${label}$`) }));
      await run("clear; echo key-$((40+2))");
      await see("key-42");
      await key("↑");
      await key("⏎");
      await until("ran again", async () => (await text(p)).includes("key-42"));
      await run("clear; sleep 100; echo never");
      await sleep(500);
      await key("ctrl");
      await p.keyboard.type("c");
      await run("clear; echo stopped-$((40+2))");
      await see("stopped-42");
      await run("sleep 100");
      await sleep(500);
      await key("\\^C");
      await run("echo again-$((40+2))");
      await see("again-42");
    } else {
      step("window of its own");
      const [popup] = [await context.newPage()];
      await popup.goto(`${p.url().split("?")[0]}?term=${encodeURIComponent(await active())}`);
      await until("the popup", async () => (await text(popup)).length > 5);
      await popup.close();
      step("keys");
      await run("cat -v");
      await sleep(300);
      await focus();
      await p.keyboard.press("Shift+Enter");
      await p.keyboard.press("F5");
      await see("^[[15~");
      await p.keyboard.press("Control+c");
    }

    step("put a tab to sleep and pick it up");
    await run("clear; echo sleeper-$((40+2))");
    await see("sleeper-42");
    const first = await active();
    await shell();
    const second = await active();
    assert.notEqual(first, second);
    const tab = (id) => p.locator(".kt-tab", { hasText: id });
    await menu(tab(first), "Detach");
    await p.locator(".kt-tab.kt-sleeping", { hasText: first }).waitFor();
    await press(tab(first).locator("span"));
    await see("sleeper-42");

    if (touch) {
      step("no minimizing with a finger");
      assert.equal(await p.locator(".kt-tab-min").count(), 0);
      await p.evaluate((id) => localStorage.setItem("kisterminal-minimized", JSON.stringify([id])), first);
      await p.reload();
      await tab(first).waitFor();
      assert.equal(await p.locator(".kt-minimized").count(), 0, "small, although nothing can be minimized here");
      await press(tab(first).locator("span"));
      await see("sleeper-42");
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/use-${name}-touch.png` });
    } else {
      step("minimize tabs and bring them back");
      const min = (id) => press(tab(id).locator(".kt-tab-min"));
      const small = (id) => p.locator(".kt-tab.kt-minimized", { hasText: id.slice(-4) });
      const before = (await tab(first).boundingBox()).width;
      await min(first);
      await small(first).waitFor();
      assert.ok((await small(first).boundingBox()).width < before / 2, "the tab did not shrink");
      assert.equal(await active(), second);
      assert.equal(await p.locator(".kt-modal").count(), 0);
      await run("clear; echo other-$((40+2))");
      await see("other-42");
      await min(second);
      await p.locator(".kt-empty", { hasText: "2 sessions" }).waitFor();
      assert.equal(await p.locator(".kt-tab-min").count(), 0, "only open tabs can be minimized");
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/use-${name}-minimized.png` });
      await p.reload();
      await p.locator(".kt-empty", { hasText: "2 sessions" }).waitFor();
      assert.equal(await p.locator(".kt-minimized").count(), 2, "forgotten after a reload");
      await press(small(second));
      await see("other-42");
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/use-${name}-one-small.png` });
      await press(small(first));
      await see("sleeper-42");
      assert.equal(await p.locator(".kt-minimized").count(), 0);
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/use-${name}-tabs.png` });
    }

    step("end a shell with the button and with exit");
    await menu(tab(first), "End");
    await until("one tab", async () => (await p.locator(".kt-tab").count()) === 1);
    await run("exit");
    await p.locator(".kt-start").waitFor();

    step("more shells than allowed");
    for (let n = 0; n < 8; n++) assert.ok((await context.request.post(`${p.url().split("?")[0]}api/term/sessions`, { data: {} })).ok());
    await press(p.locator(".kt-new > .kt-btn"));
    await press(p.locator(".kt-new-menu button", { hasText: "Shell" }));
    await p.locator(".kt-error").waitFor();
    await sleep(11000); // the list is asked for again meanwhile, that must not hide the message
    assert.ok(await p.locator(".kt-error").count(), "the message disappeared");
  })
));
