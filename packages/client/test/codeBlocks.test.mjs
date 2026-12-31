import assert from "node:assert/strict";
import { test } from "node:test";
import { findBlocks, parseBlocks } from "../dist/codeBlocks.js";
import { toRel } from "../dist/DownloadDialog.js";
import { trimUrl } from "../dist/links.js";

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
