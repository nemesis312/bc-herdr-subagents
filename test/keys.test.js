import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addKey, keyFor } from "../scripts/keys.mjs";

const add = (keys) => addKey(keys, "cmd-shift-a", "mod.open:subagents");
const KEYS = { global: { "cmd-q": "app.quit", "cmd--": "app.zoom_out", "cmd-shift-m": "mod.open:md-viewer" }, terminal: { "cmd-left": "send:\u0001" } };

test("adds one line and keeps everything else", () => {
  const lines = (keys) => JSON.stringify(keys, null, 2).split("\n");
  const { keys, taken } = add(KEYS);
  assert.equal(taken, undefined);
  assert.deepEqual(lines(keys).filter((line) => !line.includes("cmd-shift-a")), lines(KEYS));
  assert.equal(keys.global["cmd-shift-a"], "mod.open:subagents");
  assert.deepEqual(add({}).keys, { global: { "cmd-shift-a": "mod.open:subagents" } });
});

test("a second run changes nothing", () => {
  assert.deepEqual(add(add(KEYS).keys), { keys: null, taken: undefined });
});

test("a key in use is left alone, in any section and order", () => {
  for (const [section, key] of [["global", "cmd-shift-a"], ["terminal", "shift-cmd-a"], ["layout:main", "Cmd-Shift-A"]]) {
    const { keys, taken } = add({ ...KEYS, [section]: { ...KEYS[section], [key]: "terminal.select_all" } });
    assert.equal(keys, null);
    assert.deepEqual(taken, { section, bound: "terminal.select_all" });
  }
});

test("each system has its own key, and the gallery's file has both", () => {
  assert.deepEqual(["darwin", "win32", "linux"].map(keyFor), ["cmd-shift-a", "ctrl-shift-a", "ctrl-shift-a"]);
  const gallery = JSON.parse(readFileSync(new URL("../keys.json", import.meta.url), "utf8"));
  assert.deepEqual(gallery, { global: { "cmd-shift-a": "mod.open:subagents", "ctrl-shift-a": "mod.open:subagents" } });
  for (const platform of ["darwin", "win32"]) {
    assert.deepEqual(addKey(gallery, keyFor(platform), "mod.open:subagents"), { keys: null, taken: undefined }, "after adding it from the gallery");
    assert.deepEqual(Object.keys(addKey(KEYS, keyFor(platform), "mod.open:subagents").keys.global), [keyFor(platform), ...Object.keys(KEYS.global)], "only its own");
  }
});
