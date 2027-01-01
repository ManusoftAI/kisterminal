// A phone sleeps and wakes up, in all browsers. Between browser and server stands a network that can go silent:
// connections stay open, but nothing gets through and nobody is told. That is what iOS leaves behind.
import assert from "node:assert/strict";
import { connect, createServer } from "node:net";
import { DEVICES, sleep, tell, text, until } from "./common.mjs";

function network(port, to) {
  const net = { mode: "fine", sockets: 0, open: new Set() };
  createServer((a) => {
    if (net.mode === "refuse") return a.destroy();
    const link = { dead: net.mode === "silent" };
    net.open.add(link);
    a.on("error", () => {}).on("close", () => net.open.delete(link));
    if (link.dead) return a.resume();
    const b = connect(to, "127.0.0.1").on("error", () => a.destroy());
    a.on("data", (d) => {
      if (link.dead) return;
      if (/^upgrade: websocket/im.test(d.toString("latin1"))) net.sockets++;
      b.write(d);
    });
    b.on("data", (d) => link.dead || a.write(d));
    a.on("end", () => link.dead || b.end());
    b.on("end", () => link.dead || a.end());
  }).listen(port);
  net.sleep = () => net.open.forEach((l) => (l.dead = true));
  return net;
}

const WAKE = {
  visible: () => document.dispatchEvent(new Event("visibilitychange")),
  pageshow: () => window.dispatchEvent(new Event("pageshow")),
  online: () => window.dispatchEvent(new Event("online")),
  // No event at all, only timers that stood still
  nothing: () => { for (const end = Date.now() + 7000; Date.now() < end; ); },
};

await Promise.all(Object.keys(DEVICES).map((name, i) => {
  const net = network(6482 + i, 5482 + i);
  return tell("wake", name, 6482 + i, async ({ p, context, press, run, see, shell, scrollUp }, step) => {
    const once = async (words) => assert.equal((await text(p)).split(words).length - 1, 1, `${words} more than once`);

    step("short look away, connection is fine");
    await sleep(1500);
    const before = net.sockets;
    for (let i = 0; i < 3; i++) await p.evaluate(WAKE.visible);
    await run("echo fine-$((40+1))");
    await see("fine-41");
    await sleep(3500);
    assert.equal(net.sockets, before, "connected again without need");
    await once("fine-41");

    for (const how of Object.keys(WAKE)) {
      step(`type after the sleep, told by: ${how}`);
      net.sleep();
      await p.evaluate(WAKE[how]);
      await run(`echo ${how}-$((40+2))`); // at once, before anybody can know
      await see(`${how}-42`, 20000);
      await once(`${how}-42`);
    }

    step("scroll after the sleep");
    await run("clear; seq 1 300; echo end-$((40+2))");
    await see("end-42");
    net.sleep();
    await p.evaluate(WAKE.visible);
    await scrollUp(400);
    await until("older lines", async () => !(await text(p)).includes("end-42"), 20000);
    await sleep(1000);
    assert.ok(!(await text(p)).includes("end-42"), "jumped back to the end");
    await run("echo"); // any key leaves the history
    await run("clear; echo down-$((40+2))");
    await see("down-42");

    step("output while asleep");
    await run("sleep 3; echo meanwhile-$((40+2))");
    await sleep(700); // Enter has to get through before the network goes
    net.sleep();
    await sleep(4000);
    assert.ok(!(await text(p)).includes("meanwhile-42"));
    await p.evaluate(WAKE.visible);
    await see("meanwhile-42", 20000);

    step("two tabs");
    await shell();
    await run("echo second-$((40+2))");
    await see("second-42");
    net.sleep();
    await p.evaluate(WAKE.visible);
    await run("echo second-$((40+3))");
    await see("second-43", 20000);
    await press(p.locator(".kt-tab span").first());
    await run("echo first-$((40+3))");
    await see("first-43", 20000);

    step("network comes back much later");
    net.mode = "silent";
    net.sleep();
    await p.evaluate(WAKE.visible);
    await run("echo late-$((40+2))"); // nobody expects this any more in 20 seconds
    await sleep(20000);
    net.mode = "fine";
    await until("connected", async () => !(await p.locator(".kt-pane:visible .kt-status").count()));
    await run("echo again-$((40+2))");
    await see("again-42");
    assert.ok(!(await text(p)).includes("late-42"), "old input was sent");

    step("server away for a moment");
    net.mode = "refuse";
    net.sleep();
    await p.evaluate(WAKE.visible);
    await p.waitForSelector(".kt-pane:visible .kt-status");
    await until("the list fails, too", async () => (await p.locator(".kt-error").count()) > 0);
    net.mode = "fine";
    await until("connected", async () => !(await p.locator(".kt-pane:visible .kt-status").count()));
    await until("no error is left", async () => !(await p.locator(".kt-error").count()));
    await run("echo back-$((40+2))");
    await see("back-42");

    step("silent without any sign, page stays open");
    net.sleep();
    await until("connected by itself", async () => {
      await sleep(1000);
      return net.sockets && [...net.open].some((l) => !l.dead);
    });
    await sleep(33000);
    await run("echo itself-$((40+2))");
    await see("itself-42", 20000);

    step("shell ended while asleep");
    const gone = (await p.locator(".kt-tab.kt-active").innerText()).trim().split("\n")[0];
    net.sleep();
    assert.ok((await context.request.post(`http://localhost:${5482 + i}/api/term/sessions/${gone}/kill`, { data: {} })).ok());
    await p.evaluate(WAKE.visible);
    await until("its tab goes", async () => (await p.locator(".kt-tab").count()) === 1);
    await run("echo other-$((40+2))");
    await see("other-42");
  });
}));
process.exit();
