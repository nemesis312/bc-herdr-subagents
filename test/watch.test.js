// When the panel reads on Windows. Most of these use a PC made of numbers: its clock moves in steps, its folders are
// watched as Herdr does it, and each run takes the time the test says. Those marked "real" need Windows.
import assert from "node:assert/strict";
import { watch as watchFiles } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Collector } from "../mods/subagents/collect.js";
import { WHY, WindowsReader } from "../mods/subagents/reader-windows.js";
import { Pace, Watch, processesOf, systemOf } from "../mods/subagents/watch.js";
import { NEW, OLD, SIDE, START, home, lines, main, meta, register, said, transcript, usage } from "./made-up.js";

const WINDOWS = process.platform === "win32", real = { skip: !WINDOWS && "it needs Windows" };
const { SCRIPT, claude, exec, other, startClaudes, startShell, startTerminal, terminalPid } = await load();
async function load() {
  const system = await import("./system-windows.js");
  return { ...system, claude: () => system.claude, other: () => system.other, terminalPid: (name) => system.pids(name).own };
}
if (WINDOWS) startClaudes();

const settled = () => new Promise((done) => setImmediate(done));
const STEP = 50, TICK = 500, BATCH = 150; // The panel's timer, and how long Herdr gathers changes.
const SECOND = 1000, MINUTE = 60 * SECOND;
const PAUSE = 6 * SECOND; // After it, the next change shows at once.
const FOLDERS = { sessions: "C:\\Users\\me/.claude/sessions", projects: "C:\\Users\\me/.claude/projects" };
const AGENT = (session, id) => `./-p/${session}/subagents/agent-${id}`;

/** A PC with one panel. `took` is how long a run takes, and `changes` what each file says now. */
class Pc {
  constructor({ took = 400, status = "busy", terminals } = {}) {
    Object.assign(this, { now: START, took, status, session: NEW, visible: true, runs: [], shown: [], alive: new Set(Object.values(FOLDERS)), watched: new Map(), news: [], fails: null, starts: 0, checks: 0 });
    this.files = new Map(); // path -> { size, version, at }
    this.metas = new Map(); // path -> what its A line says after the path
    this.terminals = terminals ?? [{ address: "t1", pid: 10, foreground: { pid: 12 } }, { address: "t2", pid: 20, foreground: { pid: 22 } }, { address: "far/t1", pid: 30, foreground: { pid: 32 } }];
    const now = () => this.now;
    const processes = () => processesOf("t1", this.terminals);
    this.reader = new WindowsReader({ exec: (...args) => this.exec(...args), script: "C:\\mods/reader.ps1", pids: processes, now });
    this.collector = new Collector({ reader: this.reader, now });
    this.pace = new Pace({ collector: this.collector, processes, now });
    this.watch = new Watch({ watch: (path) => this.watchFolder(path), folders: FOLDERS, paces: () => [this.pace], now });
    this.save(`./-p/${NEW}.jsonl`);
  }

  /** As Herdr's watchFolder(): it rejects if the folder isn't there, and keeps what changes between two calls. */
  watchFolder(path) {
    this.starts++;
    if (!this.alive.has(path)) return Object.assign(Promise.reject(new Error("The system cannot find the path specified.")), { cancel() {} });
    const folder = this.watched.get(path) ?? { pending: [], waiter: null };
    this.watched.set(path, folder);
    if (folder.pending.length) return Object.assign(Promise.resolve(folder.pending.splice(0)), { cancel() {} });
    const promise = new Promise((done, fail) => { folder.waiter = { done, fail }; });
    return Object.assign(promise, { cancel: () => { if (this.watched.get(path) === folder) this.watched.delete(path); folder.waiter?.done([]); } });
  }

  /** Says that a file changed. `name` is below the folder, and the start is as Windows may write it. */
  touch(folder, name = "", delay = BATCH) {
    const watched = this.watched.get(FOLDERS[folder]);
    if (watched) this.news.push({ at: this.now + delay, watched, path: `\\\\?\\C:\\Users\\me\\.claude\\${folder}${name && `\\${name.replaceAll("/", "\\")}`}` });
  }

  save(path, size = 1000) {
    this.files.set(path, { size, version: (this.files.get(path)?.version ?? 0) + 1, at: this.now });
    this.touch("projects", path.slice(2));
  }

  register() { this.touch("sessions", "12.json"); }

  async exec(_command, args, { timeout }) {
    const why = args.at(-1) === WHY, answer = this.fails?.(args) ?? { code: 0, stdout: this.print(args), stderr: "" };
    // Before its first run, the reader asks whether scripts are allowed. Nearly always they are.
    if (why && !answer.stdout.startsWith("forbidden")) { this.checks++; return { code: 0, stdout: "failed\r\n", stderr: "" }; }
    const run = { at: this.now, branches: args.includes("-Ask"), why };
    this.runs.push(run);
    const took = typeof this.took === "function" ? this.took() : this.took;
    await new Promise((done) => { run.done = done; run.until = this.now + Math.min(took, timeout); });
    run.ended = this.now;
    if (took > timeout) throw new Error("timeout");
    return answer;
  }

  /** What the script would say now. The version of a file is also its tokens, so a result says which one it has. */
  print(args = []) {
    const rows = [`S\t${this.session}\t${START}\tcli\t${this.status}`];
    let mark = 0;
    for (const [path, { size, version, at }] of this.files) {
      mark++;
      if (!path.includes(this.session) && !this.metas.has(path.replace(/\.jsonl$/, ".meta.json").replace(/[0-9a-f-]{36}/, this.session))) continue;
      const time = new Date(at).toISOString();
      rows.push(`F ${size}:${version}:${mark} ${path}`, `T\t${path}\t${time}\t${time}\t0\t\t\tclaude-a\thigh\t5\t0`, `U\t${path}\tclaude-a\t${version}\t0\t0\t0`, `B\t${path}\t0\tmain`);
    }
    const file = `./-p/${this.session}.jsonl`;
    if (args.includes("-Prompts")) rows.push(`P\t\tmessage\t0\t0\tv${this.files.get(file)?.version}`, `M\t${file}\t0`);
    for (const [path, fields] of this.metas) if (path.includes(this.session)) rows.push(`F 9:9:9 ${path}`, ...(fields ? [`A\t${path}\t${fields}`] : []));
    return rows.map((row) => `${row}\n`).join("");
  }

  /** One turn of the panel's timer, as in main.js. */
  tick() {
    if (!this.visible) return this.watch.stop();
    if (!this.watch.isDue(this.pace, (job) => job())) return;
    this.pace.collect("t1").then((result) => { if (result) this.shown.push({ at: this.now, result }); });
  }

  async pass(ms, during = () => {}) {
    for (const end = this.now + ms; this.now < end;) {
      this.now += STEP;
      during(this.now);
      for (const { watched, path } of this.news.filter(({ at }) => at <= this.now)) { watched.pending.push(path); }
      this.news = this.news.filter(({ at }) => at > this.now);
      for (const folder of this.watched.values()) if (folder.waiter && folder.pending.length) { folder.waiter.done(folder.pending.splice(0)); folder.waiter = null; }
      for (const run of this.runs) if (run.done && run.until <= this.now) { run.done(); run.done = null; }
      await settled();
      if ((this.now - START) % TICK === 0) this.tick();
      await settled();
    }
    return this;
  }

  /** The runs that started during this time. */
  async runsIn(ms, during) {
    const before = this.runs.length;
    await this.pass(ms, during);
    return this.runs.slice(before);
  }

  get last() { return this.shown.at(-1)?.result; }
  get version() { return this.last?.main?.models["claude-a"]?.output; }
  /** When each version of the main transcript could be seen, or a later one. */
  seen(version) { return this.shown.find(({ result }) => result.main?.models["claude-a"]?.output >= version)?.at; }
}
const MAIN = `./-p/${NEW}.jsonl`;
const quiet = async (options) => { const pc = new Pc({ status: "idle", ...options }); await pc.pass(5 * SECOND); return pc; };

test("the system: Windows, Windows with WSL, and any other", () => {
  assert.deepEqual([["windows", {}], ["windows", { wsl: "Ubuntu" }], ["macos", {}], ["linux", {}]].map(([platform, settings]) => systemOf({ platform }, settings)), ["windows", "wsl", null, null]);
  assert.equal(systemOf(null, undefined), null, "a window that isn't there yet");
});

test("a terminal's processes come from its own address, and another machine's don't count", () => {
  const { terminals } = new Pc();
  assert.deepEqual(processesOf("t1", terminals), { foreground: 12, own: 10, others: new Set([20, 22]) });
  assert.deepEqual(processesOf("t2", terminals), { foreground: 22, own: 20, others: new Set([10, 12]) });
  const none = processesOf("t9", terminals);
  assert.deepEqual([none.foreground, none.own], [undefined, undefined]);
  assert.deepEqual(processesOf("t1", [{ address: "t1", pid: null }]).foreground, undefined, "one that ended");
});

test("with Claude idle, one run a minute", async () => {
  const pc = await quiet();
  assert.equal(pc.runs.length, 1);
  const runs = await pc.runsIn(30 * MINUTE);
  assert.ok(runs.length >= 28 && runs.length <= 30, `${runs.length} runs in 30 minutes`);
  for (const [i, run] of pc.runs.entries()) if (i) assert.ok(run.at - pc.runs[i - 1].at >= MINUTE, "never two in a minute");
  assert.equal(pc.checks, 1, "whether scripts are allowed is asked only once");
});

test("during constant work a change shows within 7 s on a PC like the one measured, and a slow one rests twice what a run takes", async () => {
  for (const [took, most] of [[150, 6.5], [400, 6.5], [490, 7], [900, 7.5], [3000, 13]]) {
    const pc = await quiet({ took }), saved = new Map();
    const save = (now) => { pc.save(MAIN); saved.set(pc.files.get(MAIN).version, now); };
    await pc.pass(MINUTE, (now) => { if (now % 100 === 0) save(now); }); // 10 times a second.
    await pc.pass(30 * SECOND);
    const waits = [...saved].map(([version, at]) => pc.seen(version) - at);
    assert.ok(Math.max(...waits) <= most * SECOND, `${took} ms a run: ${Math.max(...waits)} ms`);
    assert.equal(pc.version, pc.files.get(MAIN).version, "the last one too");
    for (const [i, run] of pc.runs.entries()) if (i) assert.ok(run.at - pc.runs[i - 1].ended >= Math.max(5000, 2 * took), `${took} ms a run: it rested`);
  }
});

test("the first change after a pause shows at once", async () => {
  for (const [took, most] of [[400, 1200], [900, 1700]]) {
    const pc = await quiet({ took });
    for (let n = 0; n < 5; n++) {
      await pc.pass(6 * SECOND + 250 * n);
      const at = pc.now;
      pc.save(MAIN);
      await pc.pass(3 * SECOND);
      assert.ok(pc.seen(pc.files.get(MAIN).version) - at <= most, `${took} ms a run: ${pc.seen(pc.files.get(MAIN).version) - at} ms`);
    }
  }
});

test("constant work doesn't fill Windows' log in less than an hour and a half, whatever Claude writes in sessions", async () => {
  const STARTS = 15 * 2 ** 20 / 12000; // What fits in the log, from what log.js measures.
  for (const [took, noisy, least] of [[400, false, 1.9], [900, false, 2], [400, true, 1.5]]) {
    const pc = await quiet({ took }), { length } = await pc.runsIn(10 * MINUTE, (now) => {
      if (now % 100 === 0) pc.save(MAIN);
      if (noisy && now % 500 === 0) pc.register();
      if (noisy && now % 700 === 0) pc.terminals = [{ address: "t1", pid: 10, foreground: { pid: pc.terminals[0].foreground.pid === 12 ? 14 : 12 } }];
    });
    const hours = STARTS / (length * 6);
    assert.ok(hours >= least, `${length} starts in 10 minutes fill it in ${hours.toFixed(2)} hours`);
  }
});

test("what the person is waiting for doesn't wait for the long rest", async () => {
  /** A PC whose last run ended a moment ago, for a change that came after a pause. */
  const busy = async () => { const pc = await quiet(); await pc.pass(40 * SECOND); pc.save(MAIN); await pc.pass(1200); assert.equal(pc.version, 2); return pc; };
  const soon = async (pc, isShown, why) => { await pc.pass(2500); assert.ok(isShown(), why); };

  let pc = await busy();
  pc.save(MAIN);
  await pc.pass(2500);
  assert.equal(pc.version, 2, "any other change does wait");

  pc = await busy();
  pc.session = OLD;
  pc.save(`./-p/${OLD}.jsonl`);
  pc.register();
  await soon(pc, () => pc.last.session.id === OLD, "after /clear");

  pc = await busy();
  pc.terminals = [{ address: "t1", pid: 10, foreground: { pid: 14 } }];
  pc.session = OLD;
  pc.save(`./-p/${OLD}.jsonl`);
  await soon(pc, () => pc.last.session.id === OLD, "a new Claude in front");

  pc = await busy();
  pc.visible = false;
  await pc.pass(500);
  pc.save(MAIN);
  pc.visible = true;
  await soon(pc, () => pc.version === 3, "the tab is shown again");

  pc = await busy();
  const other = new Pace({ collector: new Collector({ reader: pc.reader, now: () => pc.now }), processes: () => processesOf("t2", pc.terminals), now: () => pc.now });
  pc.watch.isDue(other, (job) => job()); // Another Claude in the same tab, for a moment.
  pc.save(MAIN);
  await soon(pc, () => pc.version === 3, "back to the first Claude of the tab");

  pc = new Pc({ status: "idle" }); // Claude has only just started, and its file isn't there yet.
  const { print } = pc;
  pc.print = () => "";
  await pc.pass(SECOND);
  assert.equal(pc.last.state, "none");
  pc.print = print;
  pc.register();
  await soon(pc, () => pc.last.state === "empty", "Claude's file appears after the panel");

  pc = await busy();
  pc.fails = () => ({ code: 1, stdout: "", stderr: "" });
  pc.visible = false;
  await pc.pass(500);
  pc.visible = true;
  await pc.pass(1000);
  pc.fails = null;
  pc.save(MAIN);
  await soon(pc, () => pc.version === 3, "a run that failed is tried again");
});

test("a session that nobody can read doesn't start more runs than one that can", async () => {
  const pc = await quiet(), { print } = pc;
  pc.print = () => print.call(pc).replace(/^(T(\t[^\t]*){3}\t)0/gm, "$11");
  await pc.pass(MINUTE, (now) => { if (now % 100 === 0) pc.save(MAIN); });
  assert.equal(pc.last.state, "unreadable");
  assert.ok((await pc.runsIn(MINUTE, (now) => { if (now % 100 === 0) pc.save(MAIN); })).length <= 12, "in a minute");
});

test("one change is one run", async () => {
  const pc = await quiet();
  const runs = await pc.runsIn(20 * SECOND, (now) => { if (now === START + 6 * SECOND) pc.save(MAIN); });
  assert.deepEqual([runs.length, pc.version], [1, 2]);
});

test("a transcript over 20 MB is read every 10 s, its last change too, and doesn't start runs that can't read it", async () => {
  const pc = new Pc({ status: "idle", took: 700 }), saved = new Map();
  pc.save(MAIN, 30e6);
  await pc.pass(5 * SECOND);
  const runs = await pc.runsIn(MINUTE, (now) => { if (now % 100 === 0) { pc.save(MAIN, 30e6 + now - START); saved.set(pc.files.get(MAIN).version, now); } });
  assert.ok(runs.length <= 7, `${runs.length} runs in a minute`);
  await pc.pass(12 * SECOND);
  assert.equal(pc.version, pc.files.get(MAIN).version, "the last change");
  const waits = [...saved].map(([version, at]) => pc.seen(version) - at);
  assert.ok(Math.max(...waits) <= 10 * SECOND + TICK + 700, `${Math.max(...waits)} ms: 10 s, and the run`);
  const reads = pc.shown.filter(({ result }, i) => i && result !== pc.shown[i - 1].result).map(({ at }) => at);
  for (const [i, at] of reads.entries()) if (i) assert.ok(at - reads[i - 1] >= 10 * SECOND, "never sooner");

  // Other changes do start runs. They leave the big one for later, but never forget it.
  pc.metas.set(`${AGENT(NEW, "a1")}.meta.json`, "Explore\tTask\t\t\ttrue\t\t");
  pc.save(MAIN, 40e6);
  await pc.pass(12 * SECOND);
  pc.save(MAIN, 41e6);
  await pc.pass(3 * SECOND);
  const before = pc.version;
  pc.save(MAIN, 42e6);
  pc.save(`${AGENT(NEW, "a1")}.jsonl`);
  await pc.pass(3 * SECOND);
  assert.deepEqual([pc.last.agents.length, pc.version], [1, before], "the agent shows, and the big one waits");
  await pc.pass(9 * SECOND);
  assert.equal(pc.version, pc.files.get(MAIN).version);
});

test("the last change is never left out, whenever it comes", async () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 60; round++) {
    const big = round % 3 === 0, pc = new Pc({ status: "idle", took: () => 100 + random(1500) });
    const size = () => (big ? 30e6 : 1000) + (pc.now - START);
    const end = START + 8 * SECOND + random(6000);
    await pc.pass(16 * SECOND, (now) => { if (now <= end && random(6) === 0) pc.save(MAIN, size()); });
    await pc.pass(big ? 10 * SECOND : 5 * SECOND);
    assert.equal(pc.version, pc.files.get(MAIN).version, `round ${round}`);
  }
});

test("branches are looked up every 30 s while agents work, also if no file changes, and then stop", async () => {
  const pc = new Pc({ status: "idle" });
  pc.metas.set(`${AGENT(NEW, "a1")}.meta.json`, "Explore\tTask\t\t\t\t\t");
  pc.save(`${AGENT(NEW, "a1")}.jsonl`);
  await pc.pass(2 * SECOND);
  assert.equal(pc.last.agents[0].branch, "main");
  const asked = (runs) => runs.filter(({ branches }) => branches).length;
  const working = await pc.runsIn(4 * MINUTE);
  assert.ok(asked(working) >= 7 && working.length <= 8, `${asked(working)} of ${working.length} runs in 4 minutes`);
  await pc.pass(2 * MINUTE); // It is quiet after 5 minutes.
  assert.ok((await pc.runsIn(10 * MINUTE)).length <= 10, "an agent that is quiet may have ended");
  pc.status = "busy";
  pc.register();
  await pc.pass(3 * SECOND);
  assert.ok(asked(await pc.runsIn(4 * MINUTE)) >= 7, "Claude itself works");
});

test("a lookup that never gets an answer doesn't start a run after another", async () => {
  const pc = new Pc(), print = pc.print;
  await pc.pass(2 * SECOND);
  pc.print = () => print.call(pc).replace(/^B.*\n/gm, "");
  assert.ok((await pc.runsIn(5 * MINUTE)).length <= 10);
});

test("only this tab's changes run its reader", async () => {
  const pc = await quiet();
  const none = async (why, change) => assert.equal((await pc.runsIn(4 * SECOND, (now) => { if (now % SECOND === 0) change(); })).length, 0, why);
  await none("another session", () => { pc.touch("projects", `-p/${OLD}.jsonl`); pc.touch("projects", `-p/${OLD}/subagents/agent-b1.jsonl`); pc.touch("projects", "-p"); });
  await none("the Claude of another tab", () => { pc.touch("sessions", "22.json"); pc.touch("sessions", "20.json"); });
  await none("what isn't a session", () => pc.touch("sessions", "notes.txt"));
  const one = async (why, change) => { await pc.pass(PAUSE); let done = false; assert.equal((await pc.runsIn(4 * SECOND, () => { if (!done) change(); done = true; })).length, 1, why); };
  await one("behind a second shell, or outside Herdr: only a run can tell", () => pc.touch("sessions", "77.json"));
  await one("another machine's terminals mean nothing here", () => pc.touch("sessions", "32.json"));
  await one("its own", () => pc.touch("sessions", "12.json"));
  await none("now the one in front is known to be a Claude", () => pc.touch("sessions", "77.json"));
  await one("too many changes to list, in sessions", () => pc.touch("sessions"));
  await one("too many changes to list, in projects", () => pc.touch("projects"));
  await one("the session's folder", () => pc.touch("projects", `-p/${NEW}/subagents`));
  await one("a path written the usual way", () => pc.news.push({ at: pc.now, watched: pc.watched.get(FOLDERS.projects), path: `C:/Users/me/.claude/projects/-p/${NEW}.jsonl` }));
  await one("another process in front", () => { pc.terminals = [{ address: "t1", pid: 10, foreground: { pid: 14 } }]; });
  await one("which may have its Claude behind a shell", () => pc.touch("sessions", "77.json"));
});

test("after /clear it shows the new session, and follows the agents that stay in the old one", async () => {
  const pc = await quiet();
  pc.session = OLD;
  pc.save(`./-p/${OLD}.jsonl`);
  pc.metas.set(`${AGENT(OLD, "a1")}.meta.json`, "Explore\tTask\t\t\t\t\t");
  pc.save(`${AGENT(NEW, "a1")}.jsonl`);
  pc.register();
  await pc.pass(3 * SECOND);
  assert.deepEqual([pc.last.session.id, pc.last.agents.length], [OLD, 1]);
  await pc.pass(PAUSE);
  pc.save(`${AGENT(NEW, "a1")}.jsonl`);
  await pc.pass(3 * SECOND);
  assert.equal(pc.last.agents[0].models["claude-a"].output, 2, "its transcript is still where it was");
  await pc.pass(PAUSE);
  pc.save(`./-p/${OLD}.jsonl`);
  await pc.pass(3 * SECOND);
  assert.equal(pc.version, 2);
  assert.equal((await pc.runsIn(4 * SECOND, () => pc.touch("projects", `-p/${NEW}.jsonl`))).length, 0, "the old session isn't this tab's any more");
});

test("folders that don't exist yet are found when they appear", async () => {
  const pc = new Pc({ status: "idle" });
  pc.alive.clear();
  pc.fails = () => ({ code: 3, stdout: "", stderr: "" });
  await pc.pass(10 * SECOND);
  assert.deepEqual([pc.runs.length, pc.last.state, pc.pace.problem], [3, "unreadable", null]);
  const runs = await pc.runsIn(5 * MINUTE);
  assert.ok(runs.length <= 5, "one a minute while they aren't there");
  assert.ok(pc.starts <= 2 * (5 * 60 + 20), "and it asks for each one once a second");
  for (const folder of Object.values(FOLDERS)) pc.alive.add(folder);
  pc.fails = null;
  await pc.pass(3 * SECOND);
  assert.equal(pc.last.state, "empty", "with no change after it");
  await pc.pass(PAUSE);
  pc.save(MAIN);
  await pc.pass(3 * SECOND);
  assert.equal(pc.version, 2, "and they are watched");
});

test("a watch that ends, fails or never starts", async () => {
  const pc = await quiet(), end = (how) => { for (const [path, { waiter }] of [...pc.watched]) { pc.watched.delete(path); how(waiter); } };
  for (const [why, how] of [["an error", ({ fail }) => fail(new Error("stopped watching"))], ["no paths", ({ done }) => done([])], ["no word", () => {}]]) {
    end(how);
    const silent = why === "no word";
    await pc.pass(silent ? 62 * SECOND : 3 * SECOND); // Only the slow check can notice.
    await pc.pass(PAUSE);
    pc.save(MAIN);
    await pc.pass(3 * SECOND);
    assert.equal(pc.version, pc.files.get(MAIN).version, why);
    await pc.pass(2 * MINUTE);
  }
  const before = pc.starts;
  const runs = await pc.runsIn(5 * MINUTE, (now) => { if (now % 800 === 0) end(({ fail }) => fail(new Error("stopped watching"))); });
  assert.ok(runs.length <= 10 && pc.starts - before <= 2 * 320, `${runs.length} runs when watching always fails, ${pc.starts - before} tries`);
  pc.alive.clear();
  end(({ fail }) => fail(new Error("stopped watching")));
  const alone = await pc.runsIn(5 * MINUTE, (now) => { if (now % SECOND === 0) pc.save(MAIN); });
  assert.ok(alone.length >= 4 && alone.length <= 5 && pc.version > 200, "without any, the slow check goes on");
});

test("nothing is watched or run while it's hidden, and it reads again when it's shown", async () => {
  const pc = await quiet();
  assert.equal(pc.watched.size, 2);
  pc.visible = false;
  assert.equal((await pc.runsIn(5 * MINUTE, (now) => { if (now % SECOND === 0) pc.save(MAIN); })).length, 0);
  assert.equal(pc.watched.size, 0);
  pc.visible = true;
  await pc.pass(3 * SECOND);
  assert.deepEqual([pc.version, pc.watched.size], [pc.files.get(MAIN).version, 2]);
  const runs = await pc.runsIn(20 * SECOND, (now) => { if (now % 500 === 0) pc.visible = !pc.visible; });
  assert.ok(pc.watched.size <= 2 && runs.length <= 14, `${runs.length} runs in 20 s of hiding and showing`);
  for (const [i, run] of pc.runs.entries()) if (i) assert.ok(run.at - pc.runs[i - 1].ended >= 1000, "they still rest");
  pc.visible = true;
  await pc.pass(3 * SECOND);
  await pc.pass(PAUSE);
  pc.save(MAIN);
  await pc.pass(3 * SECOND);
  assert.equal(pc.version, pc.files.get(MAIN).version);
  assert.equal(pc.watched.size, 2);
});

test("hidden or closed during a run, it keeps what that run read and starts nothing", async () => {
  const pc = new Pc({ took: 2000 });
  await pc.pass(SECOND);
  pc.visible = false;
  assert.equal((await pc.runsIn(MINUTE)).length, 0);
  assert.deepEqual([pc.version, pc.watched.size], [1, 0]);
});

test("a run that fails is tried twice more, and then once a minute", async () => {
  const pc = await quiet();
  pc.fails = (args) => (args.includes("-File") ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout: "forbidden\r\n", stderr: "" });
  const tries = async (ms, change) => (await pc.runsIn(ms, change)).filter(({ why }) => why).length; // Each one asks why.
  pc.save(MAIN);
  assert.equal(await tries(20 * SECOND), 3);
  assert.deepEqual([pc.last.state, pc.pace.problem], ["unreadable", "forbidden"]);
  assert.equal(pc.runs.slice(-3).filter(({ why }) => why).length, 3, "once it's known to be forbidden, the script isn't even started");
  assert.ok(await tries(5 * MINUTE, (now) => { if (now % SECOND === 0) pc.save(MAIN); }) <= 5, "Claude's changes don't help");
  pc.visible = false;
  await pc.pass(SECOND);
  pc.visible = true;
  assert.equal(await tries(5 * SECOND), 1, "one try when it's shown again");
  pc.fails = null;
  await pc.pass(62 * SECOND);
  assert.deepEqual([pc.version, pc.pace.problem], [pc.files.get(MAIN).version, null]);
  pc.save(MAIN);
  await pc.pass(3 * SECOND);
  assert.equal(pc.version, pc.files.get(MAIN).version, "and changes count again");
});

/** Makes each run read only `count` of the transcripts that are due, the first ones by name, and say so if any are left. */
function slow(pc, count, isStuck = () => false) {
  const print = pc.print, read = new Map();
  pc.print = () => {
    if (!pc.checks) return ""; // Only asked whether it may run.
    const text = print.call(pc), due = [...pc.files].filter(([path, { version }]) => text.includes(` ${path}\n`) && read.get(path) !== version).map(([path]) => path).sort();
    const now = due.filter((path) => !isStuck(path)).slice(0, count);
    for (const path of now) read.set(path, pc.files.get(path).version);
    const left = text.split("\n").filter((line) => !/^[TUB]\t/.test(line) || now.includes(line.split("\t")[1])).join("\n");
    return left + (now.length < due.length ? "I\n" : "");
  };
}
function addAgents(pc, count) {
  for (let n = 1; n <= count; n++) {
    pc.metas.set(`${AGENT(NEW, `a${n}`)}.meta.json`, "Explore\tTask\t\t\t\t\t");
    pc.save(`${AGENT(NEW, `a${n}`)}.jsonl`);
  }
}
const states = (pc) => [...new Set(pc.shown.map(({ result }) => result.state))];

test("a first load too big for one run says it's loading, and goes on after twice what a run takes", async () => {
  const pc = new Pc({ status: "idle", took: 1000 });
  addAgents(pc, 7);
  slow(pc, 1); // Eight transcripts, so eight runs.
  await pc.pass(25 * SECOND);
  assert.deepEqual(states(pc), ["loading", "ok"]);
  assert.deepEqual([pc.runs.length, pc.pace.failures, pc.last.agents.length, pc.version], [8, 0, 7, 1]);
  for (const [i, run] of pc.runs.entries()) if (i) {
    const rest = run.at - pc.runs[i - 1].ended;
    assert.ok(rest >= 2 * SECOND && rest <= 2 * SECOND + TICK, `it rested ${rest} ms`);
  }
});

test("a load that gets no further counts as a failure, also if it reads the same file again and again", async () => {
  for (const growing of [false, true]) {
    const pc = new Pc({ status: "idle" }), stuck = `${AGENT(NEW, "a1")}.jsonl`;
    addAgents(pc, 1);
    slow(pc, 1, (path) => path === stuck);
    await pc.pass(20 * SECOND, (now) => { if (growing && now % SECOND === 0) pc.save(MAIN); });
    assert.deepEqual([states(pc), pc.last.state], [["loading", "unreadable"], "unreadable"], `growing: ${growing}`);
    assert.ok(pc.pace.failures >= 3);
    if (!growing) assert.equal(pc.runs.length, 4, "the one that got somewhere, and three that didn't");
    assert.ok((await pc.runsIn(5 * MINUTE)).length <= 6, "then once a minute");
  }
});

test("when too much changed for one run, what was there stays, and the rest follows", async () => {
  const pc = new Pc({ status: "idle" });
  addAgents(pc, 7);
  await pc.pass(5 * SECOND);
  slow(pc, 1);
  for (const path of [...pc.files.keys()]) pc.save(path);
  // The first run reads them all once more, as slow() starts without knowing any.
  await pc.pass(30 * SECOND);
  assert.deepEqual([states(pc), pc.pace.failures], [["ok"], 0]);
  assert.deepEqual([pc.version, ...pc.last.agents.map(({ models }) => models["claude-a"].output)], Array(8).fill(2));

  addAgents(pc, 9); // Two of them new.
  await pc.pass(40 * SECOND);
  assert.deepEqual([states(pc), pc.last.agents.length], [["ok"], 9], "new ones don't take away the rest");
});

/** Chooses what to read as reader.ps1 does, on a PC that reads `speed` bytes per second. The numbers are the script's. */
function byTheScript(pc, speed) {
  const print = pc.print, read = new Map(), START_MS = 300;
  let took = START_MS;
  pc.took = () => took;
  pc.print = (args) => {
    if (!pc.checks) return "";
    const given = (name) => args[args.indexOf(name) + 1], list = (name) => (args.includes(name) ? given(name).split(",") : []);
    const text = print.call(pc), waiting = new Map(list("-Wait").map((each) => each.split(":"))), [first, atLeast] = list("-First").flatMap((each) => each.split(":"));
    const due = [...text.matchAll(/^F ((\d+):\d+:(\d+)) (.+\.jsonl)$/gm)].map(([, stamp, size, mark, path]) => ({ stamp, size: Number(size), mark, path }))
      .filter(({ stamp, size, mark, path }) => read.get(path) !== stamp && !(size > 20e6 && size >= Number(waiting.get(mark) ?? Infinity)))
      .sort((a, b) => a.size - b.size);
    const same = due.filter(({ mark }) => mark === first), next = same.find(({ size }) => size >= Number(atLeast)) ?? same.at(-1);
    if (next) due.unshift(...due.splice(due.indexOf(next), 1));
    const now = new Set();
    let bytes = 0;
    const elapsed = () => START_MS + bytes / speed * 1000;
    for (const { stamp, size, path } of due) {
      const perByte = bytes > 5 * 2 ** 20 ? 1.5 * 1000 / speed : 0.00005;
      if (bytes && elapsed() + size * perByte > Number(given("-Budget"))) break;
      now.add(path);
      read.set(path, stamp);
      bytes += size;
    }
    took = elapsed();
    return text.split("\n").filter((line) => !/^[TUB]\t/.test(line) || now.has(line.split("\t")[1])).join("\n") + (now.size < due.length ? "I\n" : "");
  };
}

test("a transcript of 200 MB gets its turn while two agents keep writing", async () => {
  for (const speed of [100e6, 30e6]) {
    const pc = new Pc(), agents = ["a1", "a2"].map((id) => `${AGENT(NEW, id)}.jsonl`);
    let size = 200e6;
    pc.save(MAIN, size);
    addAgents(pc, 2);
    byTheScript(pc, speed);
    const write = (now) => { if (now % SECOND === 0) { for (const path of agents) pc.save(path, 50e3); pc.save(MAIN, size += 1000); } };
    await pc.pass(40 * SECOND, write);
    assert.deepEqual([states(pc), pc.last.agents?.length], [["loading", "ok"], 2], `${speed / 1e6} MB per second`);
    for (let minute = 0; minute < 5; minute++) {
      const before = [pc.version, ...pc.last.agents.map(({ models }) => models["claude-a"].output)];
      await pc.pass(MINUTE, write);
      const after = [pc.version, ...pc.last.agents.map(({ models }) => models["claude-a"].output)];
      assert.ok(after.every((version, i) => version > before[i]), `none is left behind: ${before} and then ${after}`);
    }
    assert.deepEqual(states(pc), ["loading", "ok"]);
    for (const [i, run] of pc.runs.entries()) if (i) assert.ok(run.at - pc.runs[i - 1].ended >= SECOND, "it still rests");
  }
});

test("a load with another error isn't only loading", async () => {
  const pc = new Pc({ status: "idle" }), locked = `${AGENT(NEW, "a1")}.jsonl`;
  addAgents(pc, 3);
  slow(pc, 1);
  const print = pc.print;
  pc.print = () => `${print()}E\t${locked}\n`;
  await pc.pass(2 * SECOND);
  assert.deepEqual([pc.last.state, pc.pace.failures], ["unreadable", 1]);
});

test("a file that can't be read is tried again, though nothing else changes", async () => {
  const pc = await quiet(), print = pc.print;
  let locked = true;
  pc.print = () => (locked ? print.call(pc).replace(/^T.*\nU.*\n/gm, `E\t${MAIN}\n`) : print.call(pc));
  pc.save(MAIN);
  await pc.pass(1500);
  assert.equal(pc.version, 1);
  locked = false;
  await pc.pass(3 * SECOND);
  assert.equal(pc.version, 2);
  pc.metas.set(`${AGENT(NEW, "a1")}.meta.json`, "Explore\tTask\t\t\t\t\t");
  pc.metas.set(`${AGENT(NEW, "a2")}.meta.json`, null); // It stays half-written.
  pc.save(MAIN);
  assert.ok((await pc.runsIn(MINUTE)).length <= 4);
});

test("turning Your messages on starts one run, also with Claude idle, and turning it off starts none", async () => {
  const pc = new Pc({ status: "idle" });
  await pc.pass(PAUSE);
  const said = () => pc.pace.prompts.messages.map(({ text }) => text), runs = pc.runs.length;
  assert.deepEqual([pc.pace.showMessages(true), pc.pace.showMessages(true)], [true, false]);
  await pc.pass(2 * SECOND);
  assert.deepEqual([pc.runs.length, said()], [runs + 1, ["v1"]]);
  await pc.pass(20 * SECOND);
  assert.equal(pc.runs.length, runs + 1, "and no more");
  pc.save(`./-p/${NEW}.jsonl`);
  await pc.pass(PAUSE);
  assert.deepEqual([pc.runs.length, said()], [runs + 2, ["v2"]], "a change is one run, as ever");
  assert.equal(await pc.pace.readMessages(), true);
  assert.equal(await pc.pace.readMessages(), false);
  pc.pace.showMessages(false);
  await pc.pass(PAUSE);
  assert.deepEqual([pc.runs.length, said()], [runs + 2, []]);

  // Hidden, it waits until it's shown.
  pc.visible = false;
  pc.pace.showMessages(true);
  await pc.pass(PAUSE);
  assert.equal(pc.runs.length, runs + 2);
  pc.visible = true;
  await pc.pass(2 * SECOND);
  assert.deepEqual([pc.runs.length, said()], [runs + 3, ["v2"]]);
});

test("turned on in the middle of a run, the next one brings the messages", async () => {
  const pc = new Pc({ took: 3000 });
  await pc.pass(SECOND);
  assert.equal(pc.runs.length, 1);
  pc.pace.showMessages(true);
  await pc.pass(13 * SECOND);
  assert.deepEqual([pc.runs.length, pc.pace.prompts.state], [2, "ok"]);
});

test("constant work takes the same runs with the messages on", async () => {
  const counts = [];
  for (const on of [false, true]) {
    const pc = new Pc();
    pc.pace.showMessages(on);
    await pc.pass(MINUTE, () => pc.save(`./-p/${NEW}.jsonl`));
    counts.push(pc.runs.length);
  }
  assert.equal(counts[0], counts[1]);
});

test("a run that never ends, a PC that sleeps and a clock that changes don't stop it", async () => {
  const pc = await quiet();
  pc.took = 1e9;
  pc.save(MAIN);
  await pc.pass(10 * SECOND);
  pc.took = 400;
  await pc.pass(25 * SECOND); // It is stopped after 9.5 s, and then rests 19.
  assert.equal(pc.version, 2);
  for (const jump of [3 * 60 * MINUTE, -60 * MINUTE, -3 * 60 * MINUTE]) {
    pc.save(MAIN);
    await pc.pass(700);
    pc.now += jump; // In the middle of a run.
    for (const run of pc.runs) if (run.done) run.until = pc.now + 100;
    await pc.pass(25 * SECOND);
    pc.save(MAIN);
    await pc.pass(3 * SECOND);
    assert.equal(pc.version, pc.files.get(MAIN).version, `${jump / MINUTE} minutes`);
  }
});

// --- With the real reader, processes and files.

/** A panel for one terminal, as main.js has it, with Node's watcher instead of Herdr's. */
function realPanel(terminal, terminals) {
  const runs = [], watchers = new Set(), processes = () => processesOf(terminal, terminals()), now = () => panel.frozen ?? Date.now();
  // With "/" in the middle, as Herdr's appHome() and home() are joined in main.js.
  const reader = new WindowsReader({ script: SCRIPT.replace(/\\mods\\subagents\\reader\.ps1$/, "/mods/subagents/reader.ps1"), pids: processes, now, exec: (...args) => { runs.push(Date.now()); return exec(...args); } });
  const pace = new Pace({ processes, now, collector: new Collector({ reader, now }) });
  const watch = (path) => {
    let watcher;
    const promise = new Promise((done, fail) => {
      watcher = watchFiles(path, { recursive: true }, (_kind, name) => done([`\\\\?\\${join(path, name ?? "")}`]));
      watcher.on("error", fail);
      watchers.add(watcher);
    }).finally(() => { watcher?.close(); watchers.delete(watcher); });
    return Object.assign(promise, { cancel: () => { watcher?.close(); watchers.delete(watcher); } });
  };
  const follow = new Watch({ watch, folders: { sessions: `${home}/.claude/sessions`, projects: `${home}/.claude/projects` }, paces: () => [pace], now });
  // `frozen` is the time while its clock stands still. Then only a change starts a run, and none of the checks now and then.
  const panel = { runs, watchers, result: null, frozen: null, isQuiet: () => !pace.run && pace.wanted === null, stop: () => { clearInterval(timer); follow.stop(); } };
  const timer = setInterval(() => {
    if (follow.isDue(pace, (job) => job())) pace.collect(terminal).then((result) => { panel.result = result ?? panel.result; });
  }, 100);
  /** Waits until the panel says so. How long that takes depends on the PC, so this only ends a test that would never end. */
  panel.until = async (is, why) => {
    for (const end = Date.now() + 120000; !(panel.result && is(panel.result));) {
      assert.ok(Date.now() < end, `${why}: ${JSON.stringify(panel.result)?.slice(0, 300)}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  return panel;
}
const isOf = (id, output) => ({ session, main }) => session?.id === id && (!output || main.models["claude-a"]?.output === output);
const terminal = (address, pid, foreground) => ({ address, pid, foreground: { pid: foreground } });

test("real: one Claude tab, two, none, and after /clear", real, async (t) => {
  const empty = await startTerminal(0), sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const terminals = () => [terminal("t1c", terminalPid("t1c"), claude().pid), terminal("t2", terminalPid("t2"), other().pid), terminal("t3", empty.pid, empty.pid)];
  const one = realPanel("t1c", terminals), panels = [one];
  try {
    await one.until(({ state }) => state === "unreadable", "Claude Code's folders don't exist yet");
    // Not busy, as then their branches would be looked up every 30 s.
    register(claude(), { status: "idle" });
    main(lines(said("msg_1", 1, usage(1))));
    await one.until(isOf(NEW, 1), "they appear");
    register(other(), { sessionId: SIDE, status: "idle" });
    main(lines(said("msg_1", 1, usage(5))), SIDE);
    const two = realPanel("t2", terminals), none = realPanel("t3", terminals);
    panels.push(two, none);
    await two.until(isOf(SIDE, 5), "two tabs, each with its own");
    await none.until(({ state }) => state === "none", "a tab without Claude");
    // What is left of the changes above.
    for (let quiet = 0; quiet < 40; quiet++) { if (!panels.every((panel) => panel.isQuiet())) quiet = 0; await sleep(100); }
    two.frozen = none.frozen = Date.now();
    const runs = panels.map((panel) => panel.runs.length), started = Date.now();
    main(lines(said("msg_1", 1, usage(1)), said("msg_2", 2, usage(2))));
    await one.until(isOf(NEW, 3), "a change");
    t.diagnostic(`a change showed after ${Date.now() - started} ms`);
    await sleep(2000);
    assert.deepEqual([two.runs.length, none.runs.length], runs.slice(1), "a change in one tab runs nothing in the others");
    two.frozen = none.frozen = null;
    assert.ok(one.runs.length > runs[0] && one.runs.length <= runs[0] + 2, `${one.runs.length - runs[0]} runs for one change`);
    register(claude(), { sessionId: OLD });
    main(lines(said("msg_3", 3, usage(7))), OLD);
    meta("a1", {}, OLD);
    transcript("a1", lines(said("msg_4", 4, usage(4))), NEW); // It stays where it was.
    await one.until((result) => isOf(OLD, 7)(result) && result.agents.length === 1 && result.agents[0].models["claude-a"]?.output === 4, "after /clear");
    await two.until(isOf(SIDE, 5), "the other tab stays the same");
  } finally { for (const panel of panels) panel.stop(); empty.stop(); }
  for (const { watchers } of panels) assert.equal(watchers.size, 0, "nothing is watched any more");
});

test("real: a Claude started inside a second shell", real, async () => {
  const { pid, shell, claude: inner, stop } = await startShell();
  register(inner);
  main(lines(said("msg_1", 1, usage(1))));
  const panel = realPanel("t5", () => [terminal("t5", pid, shell)]);
  try {
    await panel.until(isOf(NEW, 1), "the shell is in front");
    register(inner, { sessionId: OLD });
    main(lines(said("msg_1", 1, usage(9))), OLD);
    await panel.until(isOf(OLD, 9), "after /clear too");
  } finally { panel.stop(); stop(); }
});

test("real: a process that took the number of a closed Claude doesn't show its session", real, async () => {
  register(claude(), { startedAt: Date.now() - 3600e3 });
  main(lines(said("msg_1", 1, usage(1))));
  const panel = realPanel("t1c", () => [terminal("t1c", terminalPid("t1c"), claude().pid)]);
  try {
    await panel.until(({ state }) => state === "none", "an old file with its number");
    register(claude(), { sessionId: OLD, startedAt: Date.now() });
    main(lines(said("msg_1", 1, usage(2))), OLD);
    await panel.until(isOf(OLD, 2), "its own file");
  } finally { panel.stop(); }
});
