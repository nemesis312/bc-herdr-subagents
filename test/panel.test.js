// Draws the real panel with stand-ins for Herdr's modules, which this file exports itself. They only remember what was
// called on each element, so this checks what is drawn and what a click does, not how it looks.
import assert from "node:assert/strict";
import module from "node:module";
import { before, beforeEach, describe, mock, test } from "node:test";
import { FILE, INSTALL } from "../mods/subagents/limits.js";
import { Prompts } from "../mods/subagents/prompts.js";
import { WHY } from "../mods/subagents/reader-windows.js";

const HERDR = ["gpui-kit", "gpui-base", "herdr"];
module.registerHooks?.({ resolve: (name, context, next) => (HERDR.includes(name) ? { url: import.meta.url, shortCircuit: true } : next(name, context)) });

// gpui-kit and gpui-base. An element keeps the last arguments of every call.
/** Herdr throws at half of a character, and then nothing of the panel is drawn. */
const whole = (value) => { if (typeof value === "string") assert.ok(value.isWellFormed(), "half of a character"); };
function element(path) {
  const node = { path, calls: {}, kids: [] };
  const add = (kids) => { for (const kid of kids) { assert.ok(kid != null, "nothing empty is drawn"); node.kids.push(kid.node ?? kid); } };
  const self = new Proxy({}, { get: (_, name) => {
    if (name === "node") return node;
    return (...args) => {
      args.flat().forEach(whole);
      if (name === "when") { if (args[0]) args[1](self); }
      else if (name === "child") add(args);
      else if (name === "children") add(args[0]);
      else node.calls[name] = args;
      return self;
    };
  } });
  return self;
}
export class View {}
export const div = () => element(), h_flex = div, v_flex = div, svg = element;
export const Button = { new: (id) => element().id(id) };
export const PathBuilder = { stroke: div };
globalThis.window = { paint_path: div };

// herdr
let saved, zoom, claude, alsoOpen, now, limitsFile, reads, visible, tabInFront, system, noWindow, wsl, runs, watches, check, userHome;
const open = new Set(); // The panels on screen.
const redrawAll = () => { for (const panel of open) panel.dirty = true; };
export const checking = () => false, closeOverlay = () => {}, run = () => {}, home = () => userHome, props = () => ({ tab: "s1" });
const onWindows = (what) => assert.ok(system === "windows" && !wsl, `${what} is only for Windows without WSL`);
/** Nothing runs here unless a test says what it gives. */
export const exec = (command, args, options) => {
  onWindows("a run");
  // Before the first run, the reader asks whether scripts are allowed.
  if (args.at(-1) === WHY && !runs.length) return Promise.resolve({ code: 0, stdout: `${check}\r\n`, stderr: "" });
  return new Promise((done) => runs.push({ command, args, options, done }));
};
export const terminals = () => { assert.ok(!wsl, "another system's processes"); return [{ address: "t1", pid: 10, foreground: { pid: 12 } }]; };
export const appHome = () => "C:\\Users\\me\\.config\\herdr-app";
export const watchFolder = (path) => {
  onWindows("watching");
  let end;
  const watch = Object.assign(new Promise((done) => { end = done; }), { path, changed: (...paths) => { watches.delete(watch); end(paths); }, cancel: () => { watches.delete(watch); end([]); } });
  watches.add(watch);
  return watch;
};
export const focused = () => ({ tab: tabInFront }), window = () => (noWindow ? null : { visible, platform: system }), settings = () => ({ zoom, wsl });
export const panes = () => [...(claude ? [{ tab: "s1", app: "claude-code", terminal: "t1", title: "✳ Add export", focused: true }] : []), ...alsoOpen];
export const theme = () => new Proxy({}, { get: (_, color) => color });
export const shared = (key) => saved[key];
/** Like Herdr's: null without a file, and it rejects one it can't read. */
export const readTextFile = async (path) => { reads.push(path); if (limitsFile instanceof Error) throw limitsFile; return limitsFile; };
export const setShared = (key, value) => { saved[key] = JSON.parse(JSON.stringify(value)); redrawAll(); };
const setZoom = (value) => { zoom = value; redrawAll(); };

const START = Date.parse("2026-01-01T10:00:00Z");
const BRANCH = "feat/a-branch-name-much-longer-than-a-box-is-wide";
const reply = { model: "claude-opus-5-5", effort: "high", context: 129000 };
const about = { first: START - 90e3, last: START, models: { "claude-opus-5-5": { input: 1, output: 5000, cacheRead: 1, cacheWrite: 1 } }, tool: null, reply, compacted: false, branch: "main" };
const agent = (id) => ({ ...about, id, type: "general-purpose", task: "", parent: null, finished: false, stopped: false, worktree: null });
const session = () => ({ state: "ok", session: { id: "s", startedAt: START - 100e3, status: "busy" }, main: about,
  agents: [{ ...agent("a1"), branch: BRANCH, worktree: BRANCH }, agent("a2"), agent("a3")] });

const all = (node) => (node.kids ? [node, ...node.kids.flatMap(all)] : []);
const text = (node) => (node.kids ? node.kids.map(text).join("") : String(node));
const find = (node, id) => all(node).find((each) => each.calls.id?.[0] === id);

let Subagents;

/** A panel in a window of this size, in window pixels. `above` and `below` are the heights of what is around the chart, before zoom. */
class Panel {
  constructor({ width = 500, height = 900, above = 36, below = 90 } = {}) {
    Object.assign(this, { width, height, above, below, data: session(), timers: [], later: [], copied: [], jobs: [], collects: 0, told: {}, wholes: [], dirty: true, asks: [], typed: "", stamp: 1 });
    this.cx = { notify: () => { this.dirty = true; }, spawn: (job) => this.jobs.push(job), write_to_clipboard: (text) => { whole(text); this.copied.push(text); },
      timer: { every: (_ms, job) => this.timers.push(job), after: (_ms, job) => this.later.push(job) } };
    this.view = new Subagents();
    this.view.init({}, this.cx);
    if (claude && system === "macos") this.view.session.collector = this.collector();
    open.add(this);
  }

  /** A stand-in for the one of macOS, with the real Prompts. `typed` has its lines, or is a promise of them. */
  collector() {
    const prompts = new Prompts({ now: () => now, ask: (file) => { this.asks.push(file.path); return this.typed; } });
    const transcript = () => ({ session: this.data.session.id, file: { path: `${this.data.session.id}.jsonl`, stamp: String(this.stamp), size: 1, inode: "1" } });
    return { prompts, collect: async () => { this.collects++; return this.data; }, showMessages: (on) => prompts.turn(on),
      readMessages: () => prompts.read(this.data.session ? transcript() : null) };
  }

  /** Draws until nothing asks for more. Like Herdr, it reports a size when it changes in window pixels. */
  draw() {
    for (let frames = 0; this.dirty; frames++) {
      assert.ok(frames < 10, "it stops drawing");
      this.dirty = false;
      this.root = this.view.render(this.cx).node;
      const body = find(this.root, "subagents-body");
      if (body) this.wholes.push("overflow_y_scrollbar" in body.calls);
      for (const [id, height] of [["subagents", this.height], ["above", this.above * zoom], ["below", this.below * zoom]]) {
        const node = find(this.root, id);
        if (!node || this.told[id] === height) continue;
        this.told[id] = height;
        node.calls.on_size_change[0]({ width: this.width, height }, this.cx);
      }
    }
    return this;
  }

  /** Lets the panel read the session again. */
  async read(ms = 2500) {
    now += ms;
    for (const job of this.timers) job(this.cx);
    for (const job of this.jobs.splice(0)) await job(this.cx);
    return this;
  }

  /** Lets time pass without waiting for what is still going on, such as a run. */
  async pass(ms) {
    const start = () => { for (const job of this.jobs.splice(0)) job(this.cx); };
    start(); // Those from init().
    for (const end = now + ms; now < end;) {
      now += 500;
      for (const job of this.timers) job(this.cx);
      start();
      await new Promise((done) => setImmediate(done));
    }
    return this.draw();
  }

  click(id) {
    find(this.root, id).calls.on_click[0]({}, this.cx);
    for (const panel of open) panel.draw();
  }

  /** What is on screen, from top to bottom: headings, and the parts of the Agents section below its own. */
  get parts() {
    return all(this.root).flatMap((each) => {
      if (each.calls.font_medium) return [text(each)];
      if (each.calls.id?.[0] === "box-main") return ["chart"];
      return each.kids.includes("Main session") ? ["details"] : each.kids.filter((kid) => /^All sections are off/.test(kid));
    });
  }

  get whole() { return this.wholes.at(-1); }
}
const panel = async (options) => (await new Panel(options).draw().read()).draw();

const NAMES = { agents: "Agents", limits: "Plan limits", usage: "Model usage" };
const ORDERS = [["agents", "limits", "usage"], ["agents", "usage", "limits"], ["limits", "agents", "usage"], ["limits", "usage", "agents"], ["usage", "agents", "limits"], ["usage", "limits", "agents"]];
const savedOrder = () => saved["subagents.sections"].map(({ id }) => id);

describe("the panel", { skip: !module.registerHooks && "needs Node 22.15 or newer" }, () => {
  before(async () => {
    mock.method(Date, "now", () => now);
    Subagents = (await import("../mods/subagents/main.js")).default;
  });
  beforeEach(() => {
    [saved, zoom, claude, now, limitsFile, reads, visible, tabInFront] = [{}, 1, true, START, null, [], true, "s1"];
    [noWindow, alsoOpen] = [false, []];
    [system, wsl, runs, watches, check, userHome] = ["macos", undefined, [], new Set(), "failed", "/home/me"];
    open.clear();
  });

  test("a setting is saved, and shows in every panel", async () => {
    const one = await panel(), two = await panel({ width: 900 });
    one.click("settings");
    one.click("switch-limits");
    assert.deepEqual(saved["subagents.sections"], [{ id: "agents", on: true }, { id: "limits", on: false }, { id: "usage", on: true }, { id: "messages", on: false }]);
    assert.deepEqual(one.parts, ["Sections", "Agents", "chart", "details", "Model usage"]);
    assert.deepEqual(two.parts, ["Agents", "chart", "details", "Model usage"], "its own settings stay closed");
    assert.deepEqual((await panel()).parts, two.parts, "a new panel");
    one.click("reset-sections");
    assert.deepEqual(two.parts, ["Agents", "chart", "details", "Plan limits", "Model usage"]);
  });

  test("the sections that are on, in order, and one settings button at the top", async () => {
    for (claude of [true, false]) for (const order of ORDERS) for (let on = 0; on < 8; on++) {
      saved["subagents.sections"] = order.map((id, i) => ({ id, on: Boolean(on & (1 << i)) }));
      const one = await panel(), shown = order.filter((_, i) => on & (1 << i));
      const expected = shown.flatMap((id) => [NAMES[id], ...(id === "agents" && claude ? ["chart", "details"] : [])]);
      const check = (parts) => {
        assert.deepEqual(one.parts, parts);
        assert.equal(all(one.root).filter((each) => each.calls.id?.[0] === "settings").length, 1);
        assert.ok(find(all(one.root).find((each) => each.calls.h?.[0] === 36), "settings"), "in the first line");
      };
      check(shown.length ? expected : ["All sections are off. Turn one on in settings."]);
      one.click("settings");
      check(["Sections", ...expected, ...(shown.length ? [] : ["All sections are off. Turn one on in settings."])]);
    }
  });

  test("the arrows move a section the way they point", async () => {
    const one = await panel();
    one.click("settings");
    assert.equal(find(one.root, "up-agents"), undefined, "already first");
    assert.equal(find(one.root, "down-messages"), undefined, "already last");
    one.click("down-agents");
    assert.deepEqual(savedOrder(), ["limits", "agents", "usage", "messages"]);
    one.click("up-usage");
    assert.deepEqual(savedOrder(), ["limits", "usage", "agents", "messages"]);
    for (const way of ["up", "down"]) {
      const { calls, kids } = find(one.root, `${way}-usage`);
      assert.deepEqual([calls.accessibility_label[0], kids[0].path], [`Move Model usage ${way}`, `mods/subagents/${way}.svg`]);
    }
  });

  test("redraws for news only", async () => {
    const one = await panel();
    one.data = session(); // The same again.
    await one.read();
    assert.equal(one.dirty, false);
    one.data.agents[1].tool = { name: "Bash", file: null };
    await one.read();
    assert.equal(one.dirty, true);
  });

  test("the whole panel scrolls when the chart has no room, and goes back once it has some to spare", async () => {
    const one = await panel({ height: 500, above: 100, below: 200 });
    const measure = (below) => {
      Object.assign(one, { below, dirty: true });
      one.draw();
      assert.equal(Boolean(find(one.root, "subagents-chart")), !one.whole, "only one of the two scrolls");
      return one.whole;
    };
    assert.equal(one.whole, false);
    assert.deepEqual([201, 182, 161, 160, 182, 200, 201].map(measure), [true, true, true, false, false, false, true]);
    one.click("settings");
    one.click("switch-agents");
    assert.equal(one.whole, true, "without a chart");
    assert.equal(measure(190), true);
    one.click("switch-agents");
    assert.equal(one.whole, false, "a chart that is back starts over");
  });

  test("a new zoom counts at once, in a window that keeps its size", async () => {
    const one = await panel({ width: 720, height: 720, above: 100, below: 200 });
    const right = () => Math.max(...all(one.root).filter((each) => each.calls.id?.[0].startsWith("box-")).map(({ calls }) => calls.left[0] + calls.w[0]));
    assert.equal(one.whole, false);
    assert.ok(right() > 480);
    for (const [value, width, whole] of [[1.5, 480, true], [1, 720, false], [1.3, 553, false]]) {
      one.wholes = [];
      setZoom(value);
      one.draw();
      assert.ok(right() <= width - 12, `${right()} at ${value}`);
      // 180 px are left for the chart at 1.5, 420 at 1 and 253 at 1.3.
      assert.deepEqual([...new Set(one.wholes)], [whole], "in every frame");
    }
  });

  test("a long branch is cut before its worktree mark, and a model before its context", async () => {
    const one = await panel();
    one.click("box-a1");
    const uncut = (end) => all(one.root).filter(({ kids }) => kids.length === 2 && text(kids[1]) === end).map(({ kids: [start, last] }) => {
      assert.ok(start.calls.truncate && start.calls.min_w?.[0] === 0, "the start gives way");
      assert.ok(last.calls.flex_none && !last.calls.truncate, "the end doesn't");
      return text(start);
    });
    assert.deepEqual(uncut(" · worktree"), [BRANCH, BRANCH], "in the box and in the details");
    assert.deepEqual(uncut(" · CTX 129k"), Array(4).fill("Opus 5.5 · high"));
  });

  test("a worktree whose branch isn't known any more", async () => {
    const one = await panel();
    Object.assign(one.data = session(), { agents: [{ ...agent("a1"), branch: null, worktree: true }, { ...agent("a2"), branch: null }] });
    (await one.read()).draw();
    const box = (id) => text(find(one.root, id));
    assert.match(box("box-a1"), /CTX 129kworktree$/);
    assert.doesNotMatch(box("box-a2"), /worktree|null/);
  });

  const MINUTE = 60e3, HOUR = 60 * MINUTE;
  const reading = (used = 62) => JSON.stringify({ v: 1, readAt: START - 100e3, fiveHour: { usedPct: used, resetsAt: START + 2 * HOUR }, sevenDay: { usedPct: 41, resetsAt: START + 50 * HOUR } });
  const has = (one, words) => text(one.root).includes(words);

  test("the plan limits follow their file, with or without a session", async () => {
    for (claude of [true, false]) {
      limitsFile = null;
      const one = await panel();
      const next = async (value) => { limitsFile = value; (await one.read()).draw(); };
      assert.ok(has(one, "Run this in a terminal"));
      assert.deepEqual([...new Set(reads)], [`/home/me/${FILE}`]);
      await next(reading());
      assert.ok(has(one, "62% used") && has(one, "Resets in 2d 2h") && !has(one, "Run this"));
      await next(reading(95));
      assert.ok(has(one, "95% used") && has(one, "Nearly used up, 5% remaining"));
      await next(new Error("too large"));
      assert.ok(has(one, "Can't read the plan limits") && !has(one, "% used"));
      await next(null);
      assert.ok(has(one, "Run this in a terminal"), "after an uninstall");
    }
  });

  test("the plan limits are read only while they can be seen", async () => {
    const one = await panel();
    const readsIn = async () => { reads = []; await one.read(); return reads.length; };
    assert.equal(await readsIn(), 1);
    visible = false;
    assert.equal(await readsIn(), 0, "a hidden window");
    [visible, tabInFront] = [true, "s2"];
    assert.equal(await readsIn(), 0, "another tab");
    tabInFront = "s1";
    one.click("settings");
    one.click("switch-limits");
    assert.equal(await readsIn(), 0, "switched off");
    one.click("switch-limits");
    assert.equal(await readsIn(), 1);
  });

  test("the files are read every 2 seconds, also after the clock goes back", async () => {
    const one = await panel();
    const readsIn = async (seconds) => { [reads, one.collects] = [[], 0]; for (let i = 0; i < seconds * 2; i++) await one.read(500); return [reads.length, one.collects]; };
    await readsIn(2);
    assert.deepEqual(await readsIn(10), [5, 5]);
    now -= HOUR;
    assert.deepEqual(await readsIn(10), [5, 5]);
  });

  test("a slow read of the plan limits is the only one", async () => {
    const one = await panel();
    let answer;
    [reads, limitsFile] = [[], new Promise((done) => { answer = done; })];
    const slow = [];
    for (let i = 0; i < 5; i++) {
      slow.push(one.read());
      await new Promise((done) => setImmediate(done));
    }
    assert.equal(reads.length, 1);
    answer(reading());
    await Promise.all(slow);
    one.draw();
    assert.ok(has(one, "62% used"));
    [limitsFile, reads] = [new Error("too large"), []];
    for (let i = 0; i < 2; i++) await one.read();
    assert.equal(reads.length, 2, "one that fails doesn't stop the next");
  });

  test("while Claude is idle, the plan limits redraw once a minute", async () => {
    limitsFile = reading();
    for (claude of [true, false]) {
      now = START;
      const one = await panel();
      one.data = { state: "empty", session: { id: "s", startedAt: START - 100e3, status: "idle" }, main: about, agents: [] };
      (await one.read()).draw();
      const start = now;
      let redraws = 0;
      while (now < start + 10 * MINUTE) {
        await one.read(500);
        if (one.dirty) redraws++;
        one.draw();
      }
      assert.equal(redraws, 10);
      assert.ok(has(one, "Updated 11m ago") && has(one, "Resets in 1h 50m"));
    }
  });

  test("Copy puts the install command on the clipboard", async () => {
    for (const width of [280, 900]) {
      const one = await panel({ width });
      one.click("copy-install");
      assert.deepEqual(one.copied, [INSTALL]);
      assert.equal(text(find(one.root, "copy-install")), "Copied");
      for (const job of one.later) job(one.cx);
      one.draw();
      assert.equal(text(find(one.root, "copy-install")), "Copy");
    }
  });

  test("a second click on Copy keeps Copied for its own time", async () => {
    const one = await panel(), label = () => text(find(one.draw().root, "copy-install"));
    one.click("copy-install");
    one.click("copy-install");
    const [first, second] = one.later;
    first(one.cx);
    assert.equal(label(), "Copied");
    second(one.cx);
    assert.equal(label(), "Copy");
  });

  test("a window that has reset shows no percentage, on screen or to a screen reader", async () => {
    const CHECK = "If this doesn't change, check that the plugin is on.", bar = (one, name) => find(one.root, `limit-${name}`);
    limitsFile = JSON.stringify({ v: 1, readAt: START - 5 * HOUR, fiveHour: { usedPct: 80, resetsAt: START - 20 * MINUTE }, sevenDay: { usedPct: 41, resetsAt: START + 50 * HOUR } });
    const one = await panel(), said = "Reset 20m ago. New numbers after Claude's next reply.";
    assert.equal(bar(one, "5-hour window").calls.accessibility_label[0], `5-hour window: ${said}`);
    assert.deepEqual(bar(one, "5-hour window").kids, [], "an empty bar");
    assert.ok(has(one, said) && has(one, "41% used") && !has(one, CHECK));
    assert.equal(text(one.root).match(/% used/g).length, 1);
    assert.ok(!/null|undefined|NaN/.test(text(one.root)));
    limitsFile = JSON.stringify({ v: 1, readAt: START - 9 * 24 * HOUR, fiveHour: null, sevenDay: { usedPct: 41, resetsAt: START - 50 * HOUR } });
    (await one.read()).draw();
    assert.ok(has(one, CHECK), "with a bar");
    limitsFile = JSON.stringify({ v: 1, readAt: START - 9 * 24 * HOUR, fiveHour: null, sevenDay: { usedPct: 41, resetsAt: null } });
    (await one.read()).draw();
    assert.ok(has(one, CHECK) && !bar(one, "Weekly"), "without any");
  });

  test("in a narrow panel, the plan limits use its full width", async () => {
    const parent = (one, child) => all(one.root).find(({ kids }) => kids.includes(child));
    // The Copy button goes below the command.
    for (const [width, beside] of [[280, false], [339, false], [340, true], [900, true]]) {
      const one = await panel({ width }), button = find(one.root, "copy-install"), box = parent(one, button), [command] = box.kids;
      assert.deepEqual(["items_start" in box.calls, "flex_1" in command.calls, "w_full" in command.calls], [beside, beside, !beside], `Copy at ${width}`);
    }
    // The line below a bar starts where the bar does only if it fits there.
    limitsFile = reading();
    for (const [width, inset] of [[280, false], [503, false], [504, true], [900, true]]) {
      const one = await panel({ width }), [, line] = parent(one, parent(one, find(one.root, "limit-Weekly"))).kids;
      assert.match(text(line), /^59% remaining/);
      assert.deepEqual(["pl" in line.calls, "pr" in line.calls], [inset, inset], `the line at ${width}`);
    }
  });

  test("the height of the plan limits counts for what scrolls, wherever they are", async () => {
    for (limitsFile of [null, reading()]) for (const order of ORDERS) {
      saved["subagents.sections"] = order.map((id) => ({ id, on: true }));
      const one = await panel(), part = order.indexOf("limits") < order.indexOf("agents") ? "above" : "below";
      assert.ok(find(find(one.root, part), limitsFile ? "limit-Weekly" : "copy-install"), `${part} in ${order}`);
    }
  });

  test("a bar says its percentage to a screen reader, and warns in another color", async () => {
    limitsFile = reading(94);
    const one = await panel(), seen = (id) => { const { calls, kids } = find(one.root, id); return [calls.role[0], calls.accessibility_label[0], kids[0].calls.w[0], kids[0].calls.bg[0]]; };
    assert.deepEqual(seen("limit-5-hour window"), ["meter", "5-hour window: 94% used", "94%", "blocked"]);
    assert.deepEqual(seen("limit-Weekly"), ["meter", "Weekly: 41% used", "41%", "muted"]);
  });

  test("a screen reader hears what the controls without text are", async () => {
    const one = await panel();
    one.click("settings");
    const heard = (id) => { const { calls } = find(one.root, id); return [calls.role?.[0], calls.accessibility_label[0]]; };
    assert.deepEqual(["settings", "down-agents", "switch-agents"].map(heard), [["button", "Panel settings"], ["button", "Move Agents down"], ["switch", "Agents: on"]]);
    one.click("switch-agents");
    assert.deepEqual(heard("switch-agents"), ["switch", "Agents: off"]);
  });

  // --- Your messages.

  const SECRET = "only-a-made-up-message", P = (seconds, text, { kind = "message", images = 0, long = 0 } = {}) => `P\t${new Date(START + seconds * 1000).toISOString()}\t${kind}\t${images}\t${long}\t${text}\n`;
  const turn = (on) => setShared("subagents.sections", ["agents", "limits", "usage", "messages"].map((id) => ({ id, on: id !== "messages" || on })));
  const OTHER = { tab: "s3", terminal: "t0", title: "" };
  /** Everything the panel remembers and has drawn. */
  const holds = (one, words) => { const { sessions, view, key, copied } = one.view; return JSON.stringify([[...sessions.all.values()].map(({ collector }) => (collector?.collector ?? collector)?.prompts), view, key, copied]).includes(words) || text(one.root).includes(words); };

  test("Your messages is off, and reads nothing, until it's turned on. A reset turns it off again", async () => {
    for (const before of [undefined, "damaged", [{ id: "messages", on: "yes" }], [{ id: "usage", on: true }, { id: "agents", on: false }, { id: "limits", on: true }]]) {
      saved["subagents.sections"] = before;
      const one = await panel();
      one.typed = P(1, SECRET);
      for (let i = 0; i < 3; i++) (await one.read()).draw();
      assert.deepEqual([one.asks, one.parts.includes("Your messages"), holds(one, SECRET)], [[], false, false], JSON.stringify(before));
      one.click("settings");
      one.click("switch-messages");
      (await one.read()).draw();
      assert.deepEqual([one.asks, one.parts.includes("Your messages"), holds(one, SECRET)], [["s.jsonl"], true, true]);
      one.click("reset-sections");
      assert.deepEqual([saved["subagents.sections"].at(-1), holds(one, SECRET)], [{ id: "messages", on: false }, false]);
      one.view.close(one.cx);
      open.clear();
    }
  });

  test("settings that can't be read turn Your messages off", async () => {
    turn(true);
    const one = await panel();
    one.typed = P(1, SECRET);
    one.stamp++;
    (await one.read()).draw();
    assert.ok(holds(one, SECRET));
    saved = { get "subagents.sections"() { throw new Error("damaged"); } };
    (await one.read()).draw();
    assert.deepEqual([holds(one, SECRET), one.parts[0]], [false, "Agents"]);
  });

  test("turning it off in one panel drops the text in all, also in a hidden one that Herdr doesn't draw", async () => {
    turn(true);
    const panels = [];
    for (let i = 0; i < 2; i++) {
      const one = new Panel();
      one.typed = P(1, SECRET);
      one.draw();
      panels.push((await one.read()).draw());
    }
    const [one, other] = panels;
    // A terminal it showed before, whose text is still there.
    alsoOpen = [OTHER];
    const former = other.view.sessions.get("t0");
    former.collector = other.collector();
    former.collector.showMessages(true);
    await former.collector.readMessages();
    assert.ok(panels.every((each) => holds(each, SECRET)) && former.collector.prompts.messages.length === 1);
    for (const hide of [() => { tabInFront = "s2"; }, () => { visible = false; }]) hide();
    open.delete(other);
    other.asks = [];
    one.click("settings");
    one.click("switch-messages");
    assert.equal(holds(one, SECRET), false);
    for (const job of other.timers) job(other.cx);
    assert.deepEqual([other.view.sessions.all.size, other.asks, other.dirty], [2, [], true]);
    assert.equal(holds(other.draw(), SECRET), false);
  });

  test("what was typed in a terminal that closes is gone, also while the panel is hidden", async () => {
    const one = await typing(P(1, SECRET)), former = one.view.sessions.get("t0");
    [former.collector, alsoOpen] = [one.collector(), [OTHER, { tab: "s1", mod: "subagents" }]];
    tabInFront = "s2";
    for (const job of one.timers) job(one.cx);
    assert.deepEqual([one.view.sessions.all.size, holds(one, SECRET)], [2, true]);
    [alsoOpen, claude] = [alsoOpen.slice(1), false];
    for (const job of one.timers) job(one.cx);
    assert.deepEqual([[...one.view.sessions.all.keys()], holds(one.draw(), SECRET)], [[undefined], false]);
    [claude, tabInFront] = [true, "s1"];
    for (const job of one.timers) job(one.cx);
    assert.equal(one.view.terminal, "t1", "and back");
  });

  test("turning it off throws away a read that is still going", async () => {
    turn(true);
    const one = new Panel().draw();
    let answer;
    one.typed = new Promise((done) => { answer = done; });
    const reading = one.read();
    while (!one.asks.length) await new Promise(setImmediate);
    turn(false);
    one.draw();
    answer(P(1, SECRET));
    await reading;
    assert.deepEqual([holds(one.draw(), SECRET), one.view.session.collector.prompts.state], [false, null]);
  });

  /** A panel with the section on and these messages. `say` gives it others. */
  async function typing(lines, options) {
    turn(true);
    const one = new Panel(options);
    const say = async (next) => { one.typed = next; one.stamp++; (await one.read()).draw(); };
    one.draw();
    await say(lines);
    return Object.assign(one, { say });
  }
  const idOf = (seconds) => `${new Date(START + seconds * 1000).toISOString()}#0`;
  const listed = (one) => all(one.root).map(({ calls }) => calls.id?.[0]).filter((id) => id?.startsWith("message-")).map((id) => (Date.parse(id.slice(8, -2)) - START) / 1000);
  const row = (one, seconds) => find(one.root, `message-${idOf(seconds)}`), copyOf = (one, seconds) => find(one.root, `copy-${idOf(seconds)}`);
  const many = (count) => Array.from({ length: count }, (_, i) => P(i + 1, `Message ${i + 1}.`)).join("");
  const clockOf = (seconds) => new Date(START + seconds * 1000).toTimeString().slice(0, 5);

  test("the latest 5 messages with their times, all of them, and back", async () => {
    const one = await typing(many(31));
    assert.deepEqual(listed(one), [31, 30, 29, 28, 27]);
    assert.equal(text(row(one, 31)), `Message 31.${clockOf(31)}`);
    assert.equal(text(find(one.root, "all-messages")), "Show all 31");
    one.click("all-messages");
    assert.deepEqual([listed(one).length, listed(one).at(-1), text(find(one.root, "all-messages"))], [31, 1, "Show last 5"]);
    one.click("all-messages");
    assert.equal(listed(one).length, 5);
    await one.say(many(5));
    assert.equal(find(one.root, "all-messages"), undefined);
  });

  test("a click opens a message and another closes it, and Copy gives its exact text", async () => {
    const WHOLE = 'First "line"\n\n\tthen <b>this</b> https://example.com/' + "x".repeat(3000), one = await typing(P(1, JSON.stringify(WHOLE).slice(1, -1).replaceAll('\\"', "\u0001")) + P(2, "Other"));
    const isOpen = () => text(row(one, 1)).length > 2000;
    assert.deepEqual([isOpen(), copyOf(one, 1)], [false, undefined]);
    assert.match(text(row(one, 1)), /^First "line" then <b>this<\/b> https/);
    const [words] = row(one, 1).kids;
    assert.deepEqual([words.calls.max_h[0], words.calls.line_height[0], "overflow_hidden" in words.calls, words.calls.min_w[0]], [36, "18px", true, 0], "two lines");
    one.click(`message-${idOf(1)}`);
    assert.equal(text(row(one, 1)), WHOLE.replace("\t", "    "));
    assert.ok(!("max_h" in row(one, 1).kids[0].calls));
    assert.equal(find(row(one, 1), `copy-${idOf(1)}`), undefined, "a click on Copy isn't one on the message");
    one.click(`copy-${idOf(1)}`);
    assert.deepEqual([one.copied, isOpen()], [[WHOLE], true]);
    one.click(`message-${idOf(1)}`);
    assert.deepEqual([isOpen(), copyOf(one, 1)], [false, undefined]);
  });

  test("only the button that was clicked says Copied", async () => {
    const one = await typing(P(1, "Same") + P(2, "Same"));
    for (const seconds of [1, 2]) one.click(`message-${idOf(seconds)}`);
    const labels = () => [copyOf(one, 1), copyOf(one, 2), find(one.root, "copy-install")].map(text);
    for (const [id, said] of [[`copy-${idOf(1)}`, ["Copied", "Copy", "Copy"]], [`copy-${idOf(2)}`, ["Copy", "Copied", "Copy"]], ["copy-install", ["Copy", "Copy", "Copied"]]]) {
      one.click(id);
      assert.deepEqual(labels(), said);
    }
    one.later.at(-1)(one.cx);
    one.draw();
    assert.deepEqual(labels(), ["Copy", "Copy", "Copy"]);
  });

  test("an open message stays open when others arrive, and is forgotten with another session", async () => {
    const one = await typing(many(5));
    one.click(`message-${idOf(1)}`);
    await one.say(many(9));
    assert.deepEqual([listed(one), Boolean(copyOf(one, 1))], [[9, 8, 7, 6, 5, 1], true]);
    one.data = { ...session(), session: { id: "other", startedAt: START, status: "idle" } };
    await one.say(many(6));
    assert.deepEqual([listed(one), copyOf(one, 1)], [[6, 5, 4, 3, 2], undefined]);
  });

  test("another session's messages are gone before its own are read", async () => {
    const one = await typing(P(1, SECRET));
    let answer;
    one.typed = new Promise((done) => { answer = done; });
    one.data = { ...session(), session: { id: "other", startedAt: START, status: "idle" } };
    const reading = one.read();
    while (one.asks.length < 2) await new Promise(setImmediate);
    assert.ok(!holds(one.draw(), SECRET) && has(one, "Loading…"));
    answer(P(1, "Mine"));
    await reading;
    assert.ok(has(one.draw(), "Mine"));
  });

  test("Show all closes nothing, and going back to the latest 5 does", async () => {
    const one = await typing(many(9));
    one.click(`message-${idOf(9)}`);
    one.click("all-messages");
    assert.deepEqual([listed(one).length, Boolean(copyOf(one, 9))], [9, true]);
    one.click(`message-${idOf(1)}`);
    one.click("all-messages");
    assert.deepEqual([listed(one), copyOf(one, 9)], [[9, 8, 7, 6, 5], undefined]);
  });

  test("half of a character never reaches Herdr, whatever is cut", async () => {
    const one = await typing(P(1, `${"a".repeat(99)}😀`) + P(2, "half \\ud83d") + P(3, `${"a".repeat(999)}😀 b`));
    assert.ok(row(one, 1).calls.accessibility_label[0].endsWith(`: ${"a".repeat(99)}`));
    for (const seconds of [1, 2, 3]) one.click(`message-${idOf(seconds)}`);
    one.click(`copy-${idOf(2)}`);
    assert.deepEqual(one.copied, ["half \ufffd"]);
  });

  test("what could mislead shows as a mark in the preview, the open text and the label, and Copy is exact", async () => {
    const TEXT = "rm \u202egpj.exe", SEEN = "rm \ufffdgpj.exe", one = await typing(P(1, TEXT));
    assert.equal(text(row(one, 1)), SEEN + clockOf(1));
    one.click(`message-${idOf(1)}`);
    one.click(`copy-${idOf(1)}`);
    assert.deepEqual([text(row(one, 1)), row(one, 1).calls.accessibility_label[0].split(": ")[1], one.copied], [SEEN, SEEN, [TEXT]]);
  });

  test("commands are in the terminal's font, and images and long texts say what they are", async () => {
    const one = await typing(P(1, "/model opus", { kind: "command" }) + P(2, "!ls -a", { kind: "shell" }) + P(3, "Look", { images: 2 }) + P(4, "", { images: 1 }) + P(5, "", { long: 1 }) + "P\t\tmessage\t0\t0\tNo time\n");
    one.click("all-messages");
    const font = (seconds) => row(one, seconds).kids[0].calls.font_family?.[0];
    assert.deepEqual([1, 2, 3].map((seconds) => [text(row(one, seconds)), font(seconds)]), [[`/model opus${clockOf(1)}`, "JetBrains Mono"], [`!ls -a${clockOf(2)}`, "JetBrains Mono"], [`Look${clockOf(3)}2 images`, undefined]]);
    assert.ok(has(one, `Too long to show here${clockOf(5)}Image${clockOf(4)}Look`));
    assert.deepEqual([row(one, 4), row(one, 5)], [undefined, undefined], "nothing to open or copy");
    assert.equal(text(find(one.root, "message-#0")), "No time");
    one.click("message-#0");
    assert.ok(has(one, "No timeCopy"));
  });

  test("what Your messages says without any, and the rest goes on", async () => {
    const says = (one, words) => assert.ok(has(one, words) && has(one, "Plan limits") && has(one, "Model usage"), words);
    const one = await typing("");
    says(one, "Nothing typed in this session yet.");
    one.typed = null;
    for (let i = 0; i < 3; i++) { one.stamp++; now += 10000; (await one.read()).draw(); }
    says(one, "Can't read your messages.");
    assert.ok(find(one.root, "box-main"));
    claude = false;
    says(await typing(""), "No Claude Code session in this tab.");
  });

  test("with Your messages on, the whole panel scrolls, so opening one moves nothing above it", async () => {
    for (const order of [["messages", "agents", "limits", "usage"], ["agents", "limits", "usage", "messages"]]) for (const width of [280, 1200]) {
      const one = await typing(P(1, "x".repeat(5000)), { width, height: 900 });
      setShared("subagents.sections", order.map((id) => ({ id, on: true })));
      one.draw();
      const check = () => { assert.equal(one.whole, true); assert.equal(find(one.root, "subagents-chart"), undefined); };
      check();
      one.click(`message-${idOf(1)}`);
      Object.assign(one, { above: 2000, below: 2000, dirty: true });
      one.draw();
      check();
      assert.ok(all(find(one.root, "subagents-body")).every(({ calls }, i) => !i || !Object.keys(calls).some((call) => /scroll/.test(call))), "nothing inside scrolls");
      turn(false);
      Object.assign(one, { above: 36, below: 90, dirty: true });
      one.draw();
      assert.equal(one.whole, false, "a chart can scroll by itself again");
    }
  });

  test("a screen reader hears which message a button is for", async () => {
    const one = await typing(P(1, "Fix this")), heard = (node) => node.calls.accessibility_label[0];
    assert.equal(heard(row(one, 1)), `Open message from ${clockOf(1)}: Fix this`);
    one.click(`message-${idOf(1)}`);
    assert.deepEqual([heard(row(one, 1)), heard(copyOf(one, 1))], [`Close message from ${clockOf(1)}: Fix this`, `Copy message from ${clockOf(1)}`]);
  });

  test("a hidden panel doesn't read what was typed, also if it's hidden while it reads the agents", async () => {
    turn(true);
    const one = new Panel().draw(), { collector } = one.view.session, { collect } = collector;
    collector.collect = () => { tabInFront = "s2"; return collect(); };
    await one.read();
    await one.read();
    assert.deepEqual([one.collects, one.asks], [2, []], "both started while it could be seen");
    Object.assign(collector, { collect });
    tabInFront = "s1";
    await one.read();
    assert.equal(one.asks.length, 1);
  });

  // --- On Windows, where a run is PowerShell.

  const UUID = "11111111-1111-4111-8111-111111111111", TRANSCRIPT = `./-p/${UUID}.jsonl`, AGENT = `./-p/${UUID}/subagents/agent-a1`;
  const iso = (ms) => new Date(ms).toISOString();
  const said = (path) => `F 9:${START / 1000}:1 ${path}\nT\t${path}\t${iso(START - 90e3)}\t${iso(START)}\t0\t\t\tclaude-a\thigh\t5\t0\nU\t${path}\tclaude-a\t7\t0\t0\t0\nB\t${path}\t0\tmain\n`;
  const OUTPUT = `S\t${UUID}\t${START - 100e3}\tcli\tidle\n${said(TRANSCRIPT)}${said(`${AGENT}.jsonl`)}F 9:${START / 1000}:1 ${AGENT}.meta.json\nA\t${AGENT}.meta.json\tExplore\tLook around\t\t\t\t\t\n`;
  const answer = (stdout, code = 0) => runs.at(-1).done({ code, stdout, stderr: "" });
  const onWindows = async () => { system = "windows"; const one = await new Panel().draw().pass(500); return one; };

  test("Windows: it runs the mod's script for this terminal, and watches Claude Code's two folders", async () => {
    const one = await onWindows();
    const [{ command, args, options }] = runs;
    assert.match(command, /powershell\.exe$/);
    assert.deepEqual(args.slice(args.indexOf("-File"), -2), ["-File", ".\\reader.ps1", "-Foreground", "12", "-Terminal", "10"]);
    assert.equal(options.cwd, "C:\\Users\\me\\.config\\herdr-app/mods/subagents");
    assert.deepEqual([...watches].map(({ path }) => path), ["/home/me/.claude/sessions", "/home/me/.claude/projects"]);
    answer(OUTPUT);
    await one.pass(500);
    assert.ok(has(one, "Look around"));
    await one.pass(10000);
    assert.equal(runs.length, 1);
    [...watches][1].changed(`\\\\?\\C:\\Users\\me\\.claude\\projects\\-p\\${UUID}.jsonl`);
    await one.pass(1000);
    assert.equal(runs.length, 2, "a change");
  });

  test("Windows: the runs ask for what you typed only while the section is on", async () => {
    const one = await onWindows(), asks = () => runs.at(-1).args.includes("-Prompts");
    answer(OUTPUT);
    await one.pass(20000);
    assert.deepEqual([runs.length, asks()], [1, false]);
    turn(true);
    await one.pass(1000);
    assert.deepEqual([runs.length, asks()], [2, true], "at once");
    answer(`${OUTPUT}${P(1, SECRET)}M\t${TRANSCRIPT}\t0\n`);
    await one.pass(1000);
    assert.equal(holds(one, SECRET), true);
    turn(false);
    assert.equal(holds(one.draw(), SECRET), false);
    [...watches][1].changed(`C:\\Users\\me\\.claude\\projects\\-p\\${UUID}.jsonl`);
    await one.pass(10000);
    assert.deepEqual([runs.length, asks()], [3, false]);
  });

  test("only on Windows, Plan limits says that the plugin's command needs Git", async () => {
    assert.ok(!has(await panel(), "Git"));
    for (wsl of [undefined, "Ubuntu"]) assert.ok(has(await onWindows(), "The command needs Git."));
    limitsFile = reading();
    assert.ok(!has(await onWindows(), "Git"), "once the plugin is there");
  });

  test("a panel that starts before its window waits for it to know the system", async () => {
    for (const [name, reader] of [["windows", "WindowsReader"], ["macos", "MacReader"]]) {
      [system, noWindow, runs] = [name, true, []];
      const one = new Panel(); // Until there is a window, the stand-ins take any run as an error.
      one.view.session.collector = null;
      one.draw();
      await one.pass(2000);
      assert.ok(has(one, "Loading…"), name);
      assert.deepEqual([one.view.session.collector, runs.length, watches.size], [null, 0, 0], name);
      noWindow = false;
      for (const job of one.timers) job(one.cx); // The next turn of its timer.
      const { collector } = one.view.session;
      assert.equal((collector.collector ?? collector).reader.constructor.name, reader);
      assert.equal(one.jobs.length > 0, true, "and it reads at once");
      one.view.close(one.cx);
    }
    [system, noWindow, claude] = ["macos", true, false];
    assert.ok(has(await new Panel().draw().pass(500), "No Claude Code session in this tab."), "this needs no window");
  });

  test("Windows: a branch that was looked up apart shows soon, with no other run", async () => {
    const one = await onWindows();
    answer(OUTPUT.replace(`B\t${AGENT}.jsonl\t0\tmain`, `B\t${AGENT}.jsonl\t6\t`));
    await one.pass(1000);
    assert.equal(runs.length, 2);
    assert.equal(runs[1].args.at(-2), "-Branch");
    await one.pass(1000);
    assert.ok(!has(one, "on-the-network"));
    answer(`B\t${AGENT}.jsonl\t0\ton-the-network\n`);
    await one.pass(1000);
    assert.ok(has(one, "on-the-network") && has(one, "Look around"));
    await one.pass(5000);
    assert.equal(runs.length, 2);
  });

  test("Windows: times and quiet move on with nothing running, also with Plan limits off", async () => {
    for (const on of [true, false]) {
      [now, runs] = [START, []];
      saved["subagents.sections"] = ["agents", "limits", "usage"].map((id) => ({ id, on: id !== "limits" || on }));
      const one = await onWindows();
      answer(OUTPUT);
      await one.pass(1000);
      const seen = [], status = () => { const now = text(one.root).match(/(Working|Quiet)( for)? \d+m/)?.[0]; if (now && now !== seen.at(-1)) seen.push(now); };
      for (let i = 0; i < 14; i++) { await one.pass(30000); status(); } // No run gives an answer any more.
      assert.deepEqual([seen.some((each) => /^Working 5m/.test(each)), seen.some((each) => /^Quiet/.test(each))], [true, true], seen.join(", "));
      assert.ok(runs.every(({ command }) => /powershell/.test(command)) && runs.length > 1, "those that started had no answer");
      one.view.close(one.cx);
    }
  });

  test("Windows: with WSL nothing is run or watched, and the panel knows why", async () => {
    wsl = "Ubuntu";
    const one = await onWindows();
    await one.pass(120000);
    assert.deepEqual([runs.length, watches.size, one.view.view.agents.problem], [0, 0, "wsl"]);
    assert.ok(has(one, "The subagents panel doesn't support WSL yet."));
  });

  test("Windows: with WSL, the plan limits and the settings still work", async () => {
    [wsl, limitsFile] = ["Ubuntu", reading()];
    const one = await onWindows();
    await one.pass(3000);
    assert.ok(reads.length && reads.every((path) => path === `/home/me/${FILE}`), "Herdr's home is the one in WSL");
    assert.ok(has(one, "62% used"));
    one.click("settings");
    one.click("switch-agents");
    assert.ok(!has(one, "WSL") && has(one, "62% used"));
    assert.deepEqual([saved["subagents.sections"][0], runs.length], [{ id: "agents", on: false }, 0]);
  });

  test("Windows: what to do when a file is marked as downloaded, without showing who the person is", async () => {
    [check, userHome] = ["marked", "C:\\Users\\me"];
    const one = await onWindows(), folder = "%USERPROFILE%\\.config\\herdr-app\\mods\\subagents";
    assert.deepEqual([one.view.session.problem, runs.length], ["marked", 0], "the script isn't even started");
    const said = ["Windows blocked one of this panel's files because it was downloaded. To allow only that file:",
      "1.Press Windows+R, paste this folder and press Enter:", folder, "Copy",
      "2.Right-click the file reader or reader.ps1 (not reader-mac or reader-windows) and choose Properties.",
      "3.At the bottom of the General tab, tick Unblock and choose OK.", "4.Close this panel and open it again."];
    assert.ok(has(one, said.join("")), text(one.root));
    one.click("copy-folder");
    assert.deepEqual([one.copied, text(find(one.root, "copy-folder")), text(find(one.root, "copy-install"))], [[folder], "Copied", "Copy"]);
    one.click("copy-install");
    assert.deepEqual([text(find(one.root, "copy-folder")), text(find(one.root, "copy-install"))], ["Copy", "Copied"], "the clipboard has only one");
    one.view.close(one.cx);
    userHome = "D:\\elsewhere";
    const other = await onWindows();
    assert.ok(has(other, "Enter:C:\\Users\\me\\.config\\herdr-app\\mods\\subagentsCopy"), "Herdr's folder isn't in the person's");
  });

  test("Windows: why the script can't run reaches what is drawn", async () => {
    const MESSAGES = { forbidden: "This PC doesn't allow PowerShell scripts, so the panel can't read Claude Code's files.", marked: "To allow only that file:", failed: "Can't read this session." };
    for (const problem of ["forbidden", "marked", "failed"]) {
      runs = [];
      const one = await onWindows();
      answer("", 1);
      await one.pass(500);
      answer(`${problem}\r\n`);
      await one.pass(500);
      assert.deepEqual([runs.length, one.view.view.agents.problem], [2, problem]);
      assert.deepEqual(Object.keys(MESSAGES).filter((each) => has(one, MESSAGES[each])), [problem]);
      assert.equal(Boolean(find(one.root, "copy-folder")), problem === "marked", "only that one has steps");
      assert.ok(has(one, "Plan limits") && has(one, "Model usage"));
      await one.pass(3000);
      if (problem !== "failed") { // It asks again before it starts the script.
        assert.equal(runs.at(-1).args.at(-1), WHY);
        answer("failed\r\n");
        await one.pass(500);
      }
      answer(OUTPUT);
      await one.pass(2000);
      assert.equal(one.view.session.problem, null);
      assert.ok(has(one, "Look around"), "it works again");
      one.view.close(one.cx);
    }
  });

  test("Windows: hidden, in another tab, without Claude or closed, nothing is watched", async () => {
    const one = await onWindows();
    answer(OUTPUT);
    await one.pass(2000);
    for (const [why, hide, show] of [["hidden", () => { visible = false; }, () => { visible = true; }], ["another tab", () => { tabInFront = "s2"; }, () => { tabInFront = "s1"; }], ["no Claude", () => { claude = false; }, () => { claude = true; }]]) {
      assert.equal(watches.size, 2);
      hide();
      runs = [];
      await one.pass(120000);
      assert.deepEqual([watches.size, runs.length], [0, 0], why);
      show();
      await one.pass(500);
      assert.deepEqual([watches.size, runs.length], [2, 1], `${why}, and back`);
      answer(OUTPUT);
      await one.pass(2000);
    }
    [...watches][0].changed("C:\\Users\\me\\.claude\\sessions\\12.json");
    await one.pass(1000);
    const key = one.view.key;
    one.view.close(one.cx);
    assert.equal(watches.size, 0, "closed");
    answer(OUTPUT.replace("Look around", "Too late"));
    await new Promise((done) => setImmediate(done));
    assert.deepEqual([one.view.key, one.dirty, one.view.session.data.agents[0].task], [key, false, "Look around"], "what its last run says is dropped");
  });
});
