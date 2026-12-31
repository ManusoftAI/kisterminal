import assert from "node:assert/strict";
import { test } from "node:test";
import { Shell, wrap } from "../src/shell.ts";
import { TEXTS } from "../src/texts.ts";

const plain = (s) => s.replace(/\x1b\[[?\d;]*[A-Za-z]/g, "");
const rows = (shell) => plain(shell.screen()).split("\r\n").map((r) => r.trimEnd());
const make = (lang = "en") => {
  const seen = { code: [], exits: 0 };
  const shell = new Shell(TEXTS[lang], { out: () => {}, code: (a) => seen.code.push(a), exit: () => seen.exits++ });
  shell.resize(40, 12);
  return { shell, seen };
};
const type = (shell, text) => [...text].forEach((c) => shell.type(c));

test("wraps at spaces, colours do not count", () => {
  assert.deepEqual(wrap("one two three", 8).map(plain), ["one two", "three"]);
  assert.deepEqual(wrap("\x1b[1mabcdefgh\x1b[0mij", 4).map(plain), ["abcd", "efgh", "ij"]);
  assert.ok(wrap("a ".repeat(200), 30, "  ").every((r) => plain(r).length <= 30));
});

test("commands, history, scrolling, and never more rows than there are", () => {
  const { shell, seen } = make();
  type(shell, "cat notes.md\r");
  assert.ok(rows(shell).includes("- [ ] fix the shed door"));
  type(shell, "help\r");
  assert.equal(rows(shell).length, 12);
  const before = rows(shell)[0];
  shell.type("\x1b[5;3~");
  assert.notEqual(rows(shell)[0], before);
  shell.type("\x1b[6;3~".repeat(9));
  assert.equal(rows(shell)[0], before);
  shell.type("\x1b[A");
  assert.match(rows(shell).at(-1), /\$ help$/);
  shell.type("\x03");
  type(shell, "exit\r");
  assert.equal(seen.exits, 1);
});

for (const lang of ["en", "de"]) {
  test(`the agent answers with code that is cut on the screen but whole in the answer (${lang})`, (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { shell, seen } = make(lang);
    type(shell, "agent\r");
    type(shell, "backup\r");
    t.mock.timers.tick(10_000);
    assert.equal(seen.code.length, 1);
    assert.match(seen.code[0].text, /-C \/data \.\n```/);
    shell.resize(40, 40);
    assert.ok(rows(shell).some((r) => r.startsWith("  docker run") && r.endsWith("…")), rows(shell).join("\n"));
    shell.type("\x1b");
    assert.equal(seen.code[1], null);
  });
}
