import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FILE, INSTALL, limits } from "../mods/subagents/limits.js";

const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, NOW = Date.parse("2026-01-10T12:00:00Z");
const NEXT = "New numbers after Claude's next reply.", CHECK = "If this doesn't change, check that the plugin is on.";
const UNREADABLE = { message: "Can't read the plan limits. Update the plugin or the mod." };
const WAITING = { message: "Waiting for Claude's next reply. Accounts without plan limits, such as API keys, stay like this." };

const part = (usedPct, resetsAt) => ({ usedPct, resetsAt });
const file = (fields) => JSON.stringify({ v: 1, readAt: NOW - 2 * MINUTE, fiveHour: part(62, NOW + 108 * MINUTE), sevenDay: part(41, NOW + 102 * HOUR), ...fields });
const show = (fields, now = NOW) => limits(file(fields), now);
const row = (fields, now) => show({ sevenDay: null, ...fields }, now).rows[0];
const lines = ({ rows }) => rows.map(({ name, used, left, right }) => [name, used, left, right]);

test("a reading: two bars and its age", () => {
  assert.deepEqual(show(), {
    rows: [{ name: "5-hour window", used: 62, warn: false, left: "38% remaining", right: "Resets in 1h 48m" },
      { name: "Weekly", used: 41, warn: false, left: "59% remaining", right: "Resets in 4d 6h" }],
    note: "Updated 2m ago", message: "", hint: "",
  });
  for (const [age, note] of [[0, "just now"], [59999, "just now"], [MINUTE, "1m ago"], [65 * MINUTE, "1h 5m ago"], [DAY, "1d ago"], [30 * HOUR + MINUTE, "1d 6h ago"]]) {
    assert.equal(show({ readAt: NOW - age }).note, `Updated ${note}`);
  }
});

test("from 90% it warns, and only 100% is used up", () => {
  const said = (usedPct) => { const { used, warn, left } = row({ fiveHour: part(usedPct, null) }); return [used, warn, left]; };
  assert.deepEqual(said(89.4), [89, false, "11% remaining"]);
  assert.deepEqual(said(89.5), [90, true, "Nearly used up, 10% remaining"]);
  assert.deepEqual(said(94), [94, true, "Nearly used up, 6% remaining"]);
  assert.deepEqual(said(99.6), [99, true, "Nearly used up, 1% remaining"]);
  for (const usedPct of [100, 104.2, 1e300]) assert.deepEqual(said(usedPct), [100, true, "Used up"]);
});

test("used and remaining always add up to 100", () => {
  for (let tenths = 0; tenths < 1000; tenths++) {
    const { used, left } = row({ fiveHour: part(tenths / 10, null) });
    assert.equal(used + Number(/(\d+)% remaining$/.exec(left)[1]), 100, `${tenths / 10}`);
    assert.ok(Math.abs(used - tenths / 10) < 1);
  }
});

test("a window that has reset hides its percentage", () => {
  const one = show({ readAt: NOW - HOUR, fiveHour: part(80, NOW - 20 * MINUTE) });
  assert.deepEqual(lines(one), [["5-hour window", null, `Reset 20m ago. ${NEXT}`, ""], ["Weekly", 41, "59% remaining", "Resets in 4d 6h"]]);
  assert.deepEqual([one.rows[0].warn, one.hint], [false, ""]);
  assert.equal(row({ fiveHour: part(99, NOW) }).left, `Reset just now. ${NEXT}`);
  assert.equal(row({ fiveHour: part(99, NOW + 1) }).used, 99);

  const both = show({ readAt: NOW - 8 * DAY, fiveHour: part(80, NOW - 8 * DAY + 3 * HOUR), sevenDay: part(80, NOW - 2 * DAY) });
  assert.deepEqual(lines(both).map(([, used, left]) => [used, left]), [[null, `Reset 7d 21h ago. ${NEXT}`], [null, `Reset 2d ago. ${NEXT}`]]);
  assert.equal(both.hint, CHECK);
});

test("only one window in the reading: only its bar", () => {
  assert.deepEqual(show({ fiveHour: null }).rows.map(({ name }) => name), ["Weekly"]);
  assert.deepEqual(show({ sevenDay: null }).rows.map(({ name }) => name), ["5-hour window"]);
});

test("without a reset time, a bar lasts as long as its window", () => {
  const untimed = { fiveHour: part(12, null), sevenDay: part(71, null) };
  assert.deepEqual(lines(show({ ...untimed, readAt: NOW - 5 * HOUR + 1 })), [["5-hour window", 12, "88% remaining", ""], ["Weekly", 71, "29% remaining", ""]]);
  assert.deepEqual(lines(show({ ...untimed, readAt: NOW - 5 * HOUR })), [["Weekly", 71, "29% remaining", ""]]);
  assert.deepEqual(show({ ...untimed, readAt: NOW - 7 * DAY }), { rows: [], note: "Updated 7d ago", message: NEXT, hint: CHECK });
});

test("no file, not read yet, and nothing in it yet", () => {
  const { message, command } = limits(null, NOW);
  assert.match(message, /^Run this in a terminal/);
  assert.equal(command, INSTALL);
  assert.ok(!message.includes("Git"));
  assert.deepEqual(limits(null, NOW, true), { message: `${message} The command needs Git.`, command }, "on Windows, where it's often missing");
  assert.deepEqual(limits(undefined, NOW), { message: "Loading…" });
  assert.deepEqual(show({ readAt: null, fiveHour: null, sevenDay: null }), WAITING);
  assert.deepEqual(show({ fiveHour: null, sevenDay: null }), WAITING);
});

test("a file it can't understand", () => {
  const texts = ["", "{", "null", "3", "[]", "{}", '"text"', "\0�", file().slice(0, -1), file().replace("62", "1e999")];
  const fields = [{ v: 2 }, { v: "1" }, { readAt: "now" }, { readAt: null }, { readAt: -1 }, { readAt: [1] }, { fiveHour: undefined }, { fiveHour: 62 }, { fiveHour: [] }, { fiveHour: {} },
    { fiveHour: part("62", null) }, { fiveHour: part(null, null) }, { fiveHour: part(-0.1, null) }, { sevenDay: part(1, "soon") }, { sevenDay: part(1, undefined) }, { sevenDay: part(1, -1) }];
  for (const text of [...texts, ...fields.map(file)]) assert.deepEqual(limits(text, NOW), UNREADABLE, text);
});

test("times that can't be right are never shown as such", () => {
  // A clock a little ahead is fine. A reading from tomorrow would look fresh until then.
  assert.equal(show({ readAt: NOW + MINUTE }).note, "Updated just now");
  for (const readAt of [NOW + MINUTE + 1, NOW + DAY, 1e300]) assert.deepEqual(show({ readAt }), WAITING);
  // A reset may be up to an hour further away than the window is long.
  for (const [key, length] of [["fiveHour", 5 * HOUR], ["sevenDay", 7 * DAY]]) {
    const right = (over) => show({ readAt: NOW, fiveHour: null, sevenDay: null, [key]: part(5, NOW + length + HOUR + over) }).rows[0].right;
    assert.match(right(0), /^Resets in /, key);
    assert.equal(right(1), "", key);
  }
  for (const resetsAt of [NOW + 7 * HOUR, 1e300]) assert.equal(row({ fiveHour: part(5, resetsAt) }).right, "");
  assert.deepEqual(show({ fiveHour: part(5, 7e300), readAt: NOW - 5 * HOUR, sevenDay: null }).rows, []);
  assert.match(row({ fiveHour: part(5, 0) }).left, /^Reset \d+d( \d+h)? ago\./);
});

test("the age and the time to reset change together, once a minute", () => {
  const text = file({ readAt: NOW - 100123, fiveHour: part(62, NOW + 3 * MINUTE), sevenDay: part(41, NOW + 6 * HOUR + 31234) });
  const changes = [];
  let last;
  for (let now = NOW + 500; now < NOW + 10 * MINUTE; now += 500) {
    const key = JSON.stringify(limits(text, now));
    if (last && key !== last) changes.push(now - NOW);
    last = key;
  }
  assert.deepEqual(changes, Array.from({ length: 9 }, (_, i) => (i + 1) * MINUTE));
  assert.deepEqual([limits(text, NOW + 3 * MINUTE - 1), limits(text, NOW + 3 * MINUTE)].map(({ rows }) => rows[0].right || rows[0].left), ["Resets in 1m", `Reset just now. ${NEXT}`]);
});

test("the names match the plugin's", () => {
  const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url)));
  const plugin = read("claude-plugin/.claude-plugin/plugin.json"), market = read(".claude-plugin/marketplace.json");
  assert.equal(FILE, `.claude/plugins/data/${plugin.name}-${market.name}/plan-limits.json`);
  assert.equal(INSTALL, `claude plugin install ${plugin.name} --marketplace ${new URL(plugin.repository).pathname.slice(1)}`);
});
