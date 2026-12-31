import assert from "node:assert/strict";
import { test } from "node:test";
import { rulesFor } from "../dist/agents/index.js";
import { findBlocks as find, parseBlocks } from "../dist/codeBlocks.js";
import { toRel } from "../dist/DownloadDialog.js";
import { trimUrl } from "../dist/links.js";

const claude = rulesFor("claude");
const findBlocks = (rows, blocks) => find(rows, blocks, claude);
const screen = (...lines) => lines.map((text) => ({ text, width: text.trimEnd().length }));
const fence = (lang, code) => "```" + lang + "\n" + code + "\n```";

test("parses fences and keeps tabs", () => {
  const [a, b] = parseBlocks("x", `Run:\n\n${fence("make", "all:\n\techo hi")}\n\n- item\n  ${"```"}sh\n  ls\n  ${"```"}`);
  assert.equal(a.lang, "make");
  assert.equal(a.code, "all:\n\techo hi");
  assert.equal(b.code, "ls");
});

test("a fence inside a longer fence is code", () => {
  const [a, ...rest] = parseBlocks("x", "````md\n```sh\nls\n```\n````");
  assert.equal(a.code, "```sh\nls\n```");
  assert.equal(rest.length, 0);
});

test("finds a block and returns the full text of a cut line", () => {
  const long = "docker run --rm --network host --name something-very-long image";
  const blocks = parseBlocks("x", `Run this:\n\n${fence("bash", `cd /tmp\n${long}`)}\n\nDone.`);
  const [hit] = findBlocks(screen("● Run this:", "", "  cd /tmp", "  docker run --rm --network…", "", "  Done."), blocks);
  assert.equal(hit.top, 2);
  assert.equal(hit.bottom, 3);
  assert.equal(hit.cut, true);
  assert.equal(hit.block.code, `cd /tmp\n${long}`);
});

test("finds wrapped lines and blocks cut off at the edges", () => {
  const blocks = parseBlocks("x", fence("", "first line\nsecond line is wrapped\nthird line"));
  const [wrapped] = findBlocks(screen("  first line", "  second line", "  is wrapped", "  third line"), blocks);
  assert.deepEqual([wrapped.top, wrapped.bottom], [0, 3]);
  const [cut] = findBlocks(screen("  third line", "", "  text"), blocks);
  assert.equal(cut.openTop, true);
});

test("ignores the input box and the pinned question of Claude Code", () => {
  const blocks = parseBlocks("x", fence("sh", "ls"));
  const line = "─".repeat(40);
  const hits = findBlocks(screen("❯ ls", "  ls", "", line, "❯ ls", "  ls", line, "  ls"), blocks);
  assert.deepEqual(hits.map((h) => h.top), [1]);
});

test("other programs bring their own rules, unknown ones get no buttons", () => {
  const rules = { indent: "| ", marker: /^> /, conversation: (rows) => [0, rows.length - 1] };
  const blocks = parseBlocks("x", fence("sh", "cd /tmp\nls"));
  const hits = find(screen("> cd /tmp", "| ls", "", "| cd /tmp"), blocks, rules);
  assert.deepEqual(hits.map((h) => [h.top, h.bottom]), [[0, 1]]);
  assert.equal(find(screen("  cd /tmp", "  ls", ""), blocks, rules).length, 0);
  for (const name of ["something", "constructor", null, undefined]) assert.equal(rulesFor(name), null);
});

test("no button when two different blocks fit equally well", () => {
  const blocks = [
    ...parseBlocks("a", fence("", "same start\nsame middle\nversion one")),
    ...parseBlocks("b", fence("", "same start\nsame middle\nversion two")),
  ];
  assert.equal(findBlocks(screen("  same start", "  same middle"), blocks).length, 0);
  assert.equal(findBlocks(screen("  same start", "  same middle", "  version two"), blocks)[0].block.id, "b:0");
});

test("trims punctuation from addresses", () => {
  assert.equal(trimUrl("https://a.example/x)."), "https://a.example/x");
  assert.equal(trimUrl("https://a.example/x_(y)"), "https://a.example/x_(y)");
});

test("turns pasted paths into relative ones", () => {
  for (const raw of ["/home/me/exchange/a/b.png", "~/exchange/a/b.png", "exchange/a/b.png", "a/b.png"]) {
    assert.equal(toRel(raw, "~/exchange"), "a/b.png");
  }
  assert.equal(toRel("~/exchange/", "~/exchange"), "");
  assert.equal(toRel("exchange-old/x", "~/exchange"), "exchange-old/x");
});
