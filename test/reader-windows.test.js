// What only the Windows reader can be asked: how it runs its script, and what the script does in odd places. What every
// reader must do is in collect.test.js, branches.test.js and lines.test.js. Those marked "real" need Windows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, rmdirSync, symlinkSync, unlinkSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Collector } from "../mods/subagents/collect.js";
import { POWERSHELL, WHY, WindowsReader, describe } from "../mods/subagents/reader-windows.js";
import { areSoon } from "./timing.js";
import { NEW, OLD, PROJECT, SECRET, SIDE, START, asked, calls, folder, home, lines, lookups, main, meta, outputs, register, said, tokens, tool, transcript, usage, write } from "./made-up.js";

const WINDOWS = process.platform === "win32", real = { skip: !WINDOWS && "it needs Windows" };
const { Reader, SCRIPT, claude, exec, logged, markOf, pids, print, run, startClaudes, startTerminal } = await load();
/** Like an import, but `claude` and `print` are functions: they aren't known until the tests start. */
async function load() {
  const system = await import("./system-windows.js");
  return { ...system, claude: () => system.claude, print: () => system.print };
}
if (WINDOWS) startClaudes();
const collector = ({ now, ...options } = {}) => new Collector({ reader: new Reader({ exec, home, now, ...options }), now });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// --- How the script is run, with made-up answers.

const FILE = `./-p/${NEW}.jsonl`, AGENT = `./-p/${NEW}/subagents/agent-a1`;
const LIST = [`S\t${NEW}\t1\tcli\tbusy`, `F 9:8:7 ${FILE}`, `F 3:2:1 ${AGENT}.meta.json`, `F 6:5:4 ${AGENT}.jsonl`];
const META = `A\t${AGENT}.meta.json\tExplore\tTask\t\t\t\t\t`;
const read = (path) => `T\t${path}\t2099-01-01T10:00:01Z\t2099-01-01T10:00:01Z\t0\t\t\tclaude-a\thigh\t5\t0`;
/** A collector whose script says what `state.answer` gives for its arguments. */
function fake() {
  const state = { now: Date.parse("2099-01-01T10:00:02Z"), runs: [], checks: 0, check: "failed\r\n", answer: () => "" };
  const now = () => state.now;
  state.exec = async (command, args, options) => {
    // Before the first run, it asks whether scripts are allowed.
    if (args.at(-1) === WHY && !state.runs.length) { state.checks++; return { code: 0, stdout: state.check, stderr: "" }; }
    const given = Object.fromEntries(args.slice(args.indexOf("-File")).flatMap((arg, i, all) => (i % 2 ? [] : [[arg, all[i + 1]]])));
    state.runs.push({ command, args, options, given });
    const answer = await state.answer(given, args);
    return typeof answer === "string" ? { code: 0, stdout: answer, stderr: "" } : answer;
  };
  state.reader = new WindowsReader({ exec: state.exec, script: "C:\\mods\\reader.ps1", now, pids: (terminal) => (terminal === "t1" ? { foreground: 12, own: 10 } : undefined) });
  state.collector = new Collector({ reader: state.reader, now });
  state.collect = async (ms = 0) => { state.now += ms; const result = await state.collector.collect("t1"); await new Promise((done) => setImmediate(done)); return result; };
  return state;
}
const text = (...rows) => rows.map((row) => `${row}\n`).join("");

test("one run per refresh, with what is known", async () => {
  const state = fake();
  state.answer = ({ "-Main": main }) => (main ? text(...LIST) : text(...LIST, META, read(FILE), read(`${AGENT}.jsonl`), `B\t${FILE}\t0\tone`, `B\t${AGENT}.jsonl\t0\ttwo`));
  const first = await state.collect();
  assert.deepEqual([first.main.branch, first.agents[0].branch, first.agents[0].task], ["one", "two", "Task"], "branches come with the first run");
  assert.deepEqual([state.runs[0].command, state.runs[0].args, state.runs[0].options], [POWERSHELL, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", ".\\reader.ps1",
    "-Foreground", "12", "-Terminal", "10", "-Budget", "8500"], { timeout: 9500, cwd: "C:\\mods" }]);
  assert.equal(await state.collect(5000), first, "nothing changed");
  assert.equal(state.runs.length, 2);
  const said = (run) => run.args.slice(run.args.indexOf("-Main")).join(" ");
  assert.equal(said(state.runs[1]), "-Main 7 -Since 6 -Same 9:8:7", "all but the newest have an older time");
  await state.collect(25000);
  assert.equal(said(state.runs[2]), "-Main 7 -Since 6 -Ask 7,4 -Same 9:8:7", "branches again after 30 s, in the same run");
  assert.equal(state.checks, 1, "it asks once whether it may run");
});

test("without a process there is nothing to run", async () => {
  const state = fake();
  assert.deepEqual(await state.collector.collect("t2"), { state: "none" });
  assert.deepEqual(state.runs, []);
});

test("why the script can't run", async () => {
  const state = fake();
  let why;
  state.answer = (given, args) => (args.at(-1) === WHY ? why() : { code: 1, stdout: "", stderr: "C:\\mods\\reader.ps1 no se puede cargar" });
  for (const [said, problem] of [["forbidden\r\n", "forbidden"], ["marked\r\n", "marked"], ["failed\r\n", "failed"], ["", "failed"], [{ code: 1, stdout: "", stderr: "" }, "failed"], [() => Promise.reject(new Error("timeout")), "failed"]]) {
    why = typeof said === "function" ? said : () => said;
    await state.collect();
    assert.equal(state.reader.problem, problem);
  }
  assert.deepEqual([state.runs.at(-1).args.slice(0, -1), state.runs.at(-1).options], [["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"], { timeout: 9500, cwd: "C:\\mods" }]);
  state.runs.length = 0;
  state.answer = () => ({ code: 3, stdout: "", stderr: "" });
  assert.deepEqual(await state.collect(), { state: "unreadable" });
  assert.deepEqual([state.reader.problem, state.runs.length], [null, 1], "Claude Code's folder isn't there");
  state.answer = () => ({ code: 5, stdout: "", stderr: "" });
  await state.collect();
  assert.deepEqual([state.reader.problem, state.runs.length], ["forbidden", 2], "the person chose so while the panel was open");
  state.answer = (given, args) => (args.at(-1) === WHY ? "forbidden\r\n" : text(...LIST));
  await state.collect();
  assert.deepEqual([state.reader.problem, state.runs.length, state.runs.at(-1).args.at(-1)], ["forbidden", 3, WHY], "then the script isn't started");
  state.answer = () => Promise.reject(new Error("timeout"));
  await state.collect();
  assert.equal(state.reader.problem, "failed");
  state.answer = () => "";
  assert.deepEqual([await state.collect(), state.reader.problem], [{ state: "none" }, null], "it works again");
});

test("when a run doesn't have time for every transcript, the next one goes on", async () => {
  const state = fake();
  state.answer = ({ "-Main": main }) => (main ? text(...LIST, META, read(FILE)) : text(...LIST, META, read(`${AGENT}.jsonl`), "I"));
  assert.deepEqual(await state.collect(), { state: "loading" });
  assert.equal((await state.collect()).state, "ok");
  assert.deepEqual([state.runs[1].given["-Again"], state.runs[1].given["-Same"]], [undefined, undefined], "what is left is the newest, so it's read anyway");
});

test("a transcript that was moved is read in the same refresh, and nothing is read twice", async () => {
  const state = fake(), moved = AGENT.replace(NEW, OLD) + ".jsonl";
  state.answer = ({ "-Main": main }) => (main ? text(...LIST, META) : text(...LIST, META, read(FILE), read(`${AGENT}.jsonl`)));
  assert.equal((await state.collect()).state, "ok");
  assert.equal(state.runs.length, 1);
  const list = LIST.map((line) => line.replace(`${AGENT}.jsonl`, moved));
  assert.notDeepEqual(list, LIST);
  let runs = 0;
  state.answer = () => (runs++ ? text(...list, META, read(moved)) : text(...list, META));
  const { agents } = await state.collect();
  assert.deepEqual([runs, agents.length, agents[0].reply?.model], [2, 1, "claude-a"], "its data is there at once");
  await state.collect();
  assert.equal(runs, 3, "only once");
  state.answer = () => { runs++; return text(...list.map((line) => line.replace("6:5:4", "7:6:4")), META); };
  await state.collect();
  assert.equal(runs, 5, "a file that can't be found doesn't keep it running");
});

test("a first start that takes nearly all the time is followed by a run with all of it", async () => {
  const state = fake(), { exec } = state.reader;
  let slow = 8600;
  state.reader.exec = (...args) => { state.now += slow; slow = 0; return exec(...args); };
  state.answer = ({ "-Budget": budget }) => (budget < 3000 ? text(...LIST, META, read(`${AGENT}.jsonl`), "I") : text(...ALL));
  assert.deepEqual([await state.collect(), state.collector.left.more], [{ state: "loading" }, true]);
  assert.equal((await state.collect()).state, "ok");
  assert.deepEqual([state.checks, state.runs.map(({ given }) => given["-Budget"])], [1, ["1", "8500"]]);
});

test("without time for a second run, an agent whose transcript moved isn't shown without its tokens", async () => {
  const state = fake(), moved = LIST.map((line) => line.replace(/^(F 6:5:4) .*$/, `$1 ./-p/${OLD}/subagents/agent-a1.jsonl`));
  state.answer = () => text(...ALL);
  const first = await state.collect();
  let slow = 7000;
  state.answer = (given) => {
    state.now += slow;
    // The script takes it for the one it read, until it's told otherwise.
    return text(...moved, ...(given["-Again"] === "4" ? [read(`./-p/${OLD}/subagents/agent-a1.jsonl`)] : []));
  };
  assert.equal(await state.collect(), first, "what was there stays");
  assert.equal(state.collector.left.failed, true, "so it's tried again soon");
  slow = 0;
  const { state: is, agents: [agent] } = await state.collect();
  assert.deepEqual([is, agent.reply.model], ["ok", "claude-a"]);
});

const hex = (n) => (0xa000000000000000n + BigInt(n)).toString(16) + "f";
const SECOND = 4070944800; // START, in seconds.
/** What describe() gets about `count` agents: each was last changed `ago(n)` seconds before the newest file. */
function many(count, ago) {
  const listed = new Map(), read = new Map(), due = [];
  const add = (path, size, seconds) => {
    const inode = `${1234567890 + listed.size}`, file = { path, size, inode, ms: seconds * 1000, stamp: `${size}:${seconds}:${inode}` };
    listed.set(path, file);
    read.set(path, file.stamp);
    return file;
  };
  const main = add(`./1/${NEW}.jsonl`, 75e6, SECOND);
  for (let n = 0; n < count; n++) {
    const base = `./1/${NEW}/subagents/agent-${hex(n)}`;
    add(`${base}.jsonl`, 1e6 + n, SECOND - ago(n));
    add(`${base}.meta.json`, 250, SECOND - ago(n));
    due.push(`${base}.jsonl`);
  }
  return { listed, main, read, waiting: [main], due, started: SECOND * 1000 + 500, room: 31500 };
}
const sent = (about) => { const args = describe(about); return { text: args.join(" "), ...Object.fromEntries(args.flatMap((arg, i) => (i % 2 ? [] : [[arg.slice(1), args[i + 1]]]))) }; };

test("what is known about 300 agents takes next to nothing, and even if all change it fits in a command line", () => {
  const quiet = sent({ ...many(300, () => 3600), due: [] });
  assert.equal(quiet.text, `-Main 1234567890 -Since ${SECOND - 2} -Wait 1234567890:75000000 -Same 75000000:${SECOND}:1234567890`);
  for (const [count, fits] of [[300, true], [2000, false]]) {
    const all = sent(many(count, () => 0)), items = all.Same.split(",");
    assert.ok(all.text.length <= 31500, `${all.text.length}`);
    assert.equal(items.length === 2 * count + 1, fits, `${items.length} of ${count}, ${all.text.length} characters`);
    assert.equal(all.Ask.split(",").length, 100, "the rest are asked for in the next runs");
    if (!fits) {
      assert.ok(items.length > 350);
      assert.ok(items.every((item) => /^\d+:\d+:\d+$/.test(item)), "none is cut");
      assert.ok(items.includes(`${1e6 + count - 1}:${SECOND}:${1234567890 + 2 * count - 1}`), "the largest first");
    }
  }
});

test("what the script gets has only numbers", () => {
  const about = many(50, (n) => n);
  for (const path of [...about.listed.keys()].slice(30, 60)) about.read.delete(path);
  const args = describe(about);
  assert.ok(args.includes("-Again") && args.includes("-Same") && args.includes("-Ask") && args.includes("-Wait"));
  for (const [i, arg] of args.entries()) assert.match(arg, i % 2 ? /^[\d:,]+$/ : /^-[A-Z][a-z]+$/);
});

test("a file that wasn't read is asked for, also if it's old, and one that can't be named makes it read everything", () => {
  const about = many(300, () => 3600), path = `./1/${NEW}/subagents/agent-${hex(7)}.jsonl`;
  about.read.set(path, "1:2:3");
  assert.equal(sent(about).Again, about.listed.get(path).inode);
  for (const each of about.listed.keys()) if (each !== about.main.path) about.read.delete(each);
  assert.equal(sent(about).Again.split(",").length, 600);
  assert.deepEqual(describe({ ...about, room: 3000 }), []);
  assert.deepEqual(describe({ ...about, main: undefined }), [], "without a main transcript, nobody knows whose files they are");
});

test("a clock that was wrong hides no change", () => {
  const about = many(3, () => 3600);
  assert.equal(sent({ ...about, started: (SECOND - 7200) * 1000 }).Since, `${SECOND - 7202}`, "the files are from the future");
  assert.equal(sent({ ...about, started: (SECOND + 7200) * 1000 }).Since, `${SECOND - 2}`, "the run was in the future");
  assert.equal(sent({ ...about, started: -5000 }).Since, "0");
});

test("branches: refused, not known yet, ended, and back", async () => {
  const state = fake(), row = (code, name = "") => `B\t${AGENT}.jsonl\t${code}\t${name}`;
  let answer = row(0, "one"), finished = "";
  state.answer = () => text(...LIST, `A\t${AGENT}.meta.json\tExplore\tTask\t\t\t${finished}\t\t`, read(FILE), read(`${AGENT}.jsonl`), answer);
  const branch = async () => (await state.collect(30000)).agents[0].branch;
  assert.equal(await branch(), "one");
  answer = row(5);
  assert.equal(await branch(), "one", "not known yet");
  answer = row(4);
  assert.equal(await branch(), null, "refused");
  answer = row(0, "two");
  assert.equal(await branch(), "two");
  [answer, finished] = [row(0, "three"), "true"];
  assert.equal(await branch(), "two", "it ended");
});

test("a folder that may not answer has its own run, and nothing waits for it", async () => {
  const state = fake();
  let release;
  state.answer = ({ "-Branch": path }) => (path ? new Promise((done) => { release = done; }) : text(...LIST, META, read(FILE), read(`${AGENT}.jsonl`), `B\t${FILE}\t0\tone`, `B\t${AGENT}.jsonl\t6\t`));
  const result = await state.collect();
  assert.deepEqual([result.main.branch, result.agents[0].branch], ["one", null]);
  assert.deepEqual([state.runs.length, state.runs[1].given["-Branch"], state.runs[1].options], [2, "4", { timeout: 5000, cwd: "C:\\mods" }]);
  assert.equal(state.collector.withBranches(), null, "nothing new yet");
  release(`B\t${AGENT}.jsonl\t0\tshared\n`);
  await sleep(0);
  const soon = state.collector.withBranches();
  assert.deepEqual(soon, { ...result, agents: [{ ...result.agents[0], branch: "shared" }] }, "at once, and nothing else changes");
  assert.deepEqual([state.runs.length, state.collector.withBranches(), result.agents[0].branch], [2, null, null], "with no other run, and once");
  assert.equal(await state.collect(1000), soon, "the next run has nothing to add");
  assert.equal(state.runs.filter(({ given }) => given["-Branch"]).length, 1);
  await state.collect(30000);
  assert.equal(state.runs.filter(({ given }) => given["-Branch"]).length, 2, "again after 30 s");
});

// --- What you typed, in the same run as the rest.

const typed = (text, code = 0) => [...(code ? [] : [`P\t2099-01-01T10:00:00Z\tmessage\t0\t0\t${text}`]), `M\t${FILE}\t${code}`];
const ALL = [...LIST, META, read(FILE), read(`${AGENT}.jsonl`)];
const messagesOf = (state) => [state.collector.prompts.state, state.collector.prompts.messages.map(({ text }) => text)];
/** One that shows the messages: the script gives them when it reads the main transcript. */
function showing(list = () => LIST) {
  const state = fake();
  state.said = () => typed("Hi");
  state.answer = (given) => {
    const reads = !given["-Main"] || given["-Again"] || !given["-Same"];
    return text(...list(), ...(given["-Main"] ? [] : [META, read(`${AGENT}.jsonl`)]), ...(reads ? [read(FILE), ...("-Prompts" in given ? state.said() : [])] : []));
  };
  return state;
}

test("messages: without the section, the runs are what they were, and on they get one more word", async () => {
  const off = showing(), on = showing();
  on.collector.showMessages(true);
  for (const state of [off, on]) for (const ms of [0, 5000, 25000]) await state.collect(ms);
  assert.ok(off.runs.every(({ args }) => !args.join(" ").includes("Prompts")));
  assert.deepEqual(on.runs.map(({ args }) => args), off.runs.map(({ args }) => [...args, "-Prompts"]));
  assert.deepEqual([messagesOf(off), messagesOf(on)], [[null, []], ["ok", ["Hi"]]]);
  assert.deepEqual(on.collector.result, off.collector.result);
});

test("messages: turned on though nothing changed, the transcript is read once", async () => {
  const cases = [
    [LIST, undefined, "among the newest"],
    [LIST.map((line) => line.replace("3:2:1", "3:20:1")), "7", "older than the newest"],
    [LIST.map((line) => line.replace("9:8:7", "21000000:8:7")), undefined, "a big one that was read a moment ago"],
  ];
  for (const [list, again, name] of cases) {
    const state = showing(() => list);
    await state.collect();
    const before = state.collector.result;
    state.collector.showMessages(true);
    assert.equal(await state.collect(1000), before, "the agents don't change");
    const { given } = state.runs.at(-1);
    assert.deepEqual([given["-First"], given["-Again"], given["-Wait"], /:8:7/.test(given["-Same"])], [`7:${list[1].slice(2).split(":")[0]}`, again, undefined, false], name);
    assert.deepEqual(messagesOf(state), ["ok", ["Hi"]]);
    const runs = state.runs.length;
    await state.collect(1000);
    assert.deepEqual([state.runs.length, state.runs.at(-1).given["-First"], state.runs.at(-1).given["-Again"]], [runs + 1, undefined, undefined], "once");
  }
});

test("messages: turned off while a run is going, what it found is dropped, also if it's on again", async () => {
  const state = showing();
  for (const again of [false, true]) {
    state.collector.showMessages(true);
    const going = state.collect();
    state.collector.showMessages(false);
    if (again) state.collector.showMessages(true);
    await going;
    assert.deepEqual(messagesOf(state), [null, []]);
    assert.ok(!JSON.stringify([state.collector.prompts, state.reader.last, state.collector.left, state.collector.result]).includes("Hi"));
  }
  await state.collect();
  assert.deepEqual(messagesOf(state), ["ok", ["Hi"]]);
});

test("messages: what can't be understood fails alone", async () => {
  const state = showing();
  state.collector.showMessages(true);
  state.said = () => typed("", 1);
  for (let i = 0; i < 3; i++) {
    assert.equal((await state.collect(5000)).state, "ok");
    assert.deepEqual([messagesOf(state), state.collector.left.failed, state.collector.left.messages], [["unreadable", []], false, false]);
  }
  await state.collect(5000);
  assert.ok(!state.runs.at(-1).args.includes("-Prompts"), "then it rests for 10 s");
  state.said = () => []; // An answer without its M line is no answer.
  await state.collect(10000);
  assert.deepEqual(messagesOf(state), ["unreadable", []]);
  state.said = () => typed("Hi");
  await state.collect(10000);
  assert.ok(!state.runs.at(-1).args.includes("-Prompts"), "and then 30 s");
  await state.collect(20000);
  assert.deepEqual(messagesOf(state), ["ok", ["Hi"]]);
});

test("messages: if the whole run fails, the next ones go without them for a minute", async () => {
  const state = showing(), { answer } = state;
  state.collector.showMessages(true);
  state.answer = (given, args) => (args.at(-1) === WHY ? "failed" : "-Prompts" in given ? Promise.reject(new Error("timeout")) : answer(given, args));
  assert.equal((await state.collect()).state, "unreadable");
  for (let i = 0; i < 3; i++) assert.equal((await state.collect(5000)).state, "ok", "the agents are read");
  assert.deepEqual([messagesOf(state), state.runs.filter(({ given }) => "-Prompts" in given).length], [["unreadable", []], 1]);
  state.answer = answer;
  await state.collect(60000);
  assert.deepEqual(messagesOf(state), ["ok", ["Hi"]]);
});

test("messages: not asked for while two Claudes may be the tab's, and at once when only one is", async () => {
  let list = [...LIST, `S\t${OLD}\t2\tcli\tbusy`];
  const state = showing(() => list);
  state.collector.showMessages(true);
  for (let i = 0; i < 3; i++) assert.equal((await state.collect(5000)).session.id, NEW, "the agents are as ever");
  assert.deepEqual([messagesOf(state), state.runs.map(({ given }) => "-Prompts" in given), state.collector.left.messages], [["unsure", []], [true, false, false], false]);
  list = LIST;
  await state.collect(5000);
  assert.deepEqual([messagesOf(state), state.collector.left.messages], [[null, []], true], "which starts another run");
  await state.collect(1000);
  assert.deepEqual(messagesOf(state), ["ok", ["Hi"]]);
});

test("messages: a load in parts, and no time for them", async () => {
  const state = fake();
  state.collector.showMessages(true);
  state.answer = ({ "-Main": main }) => (main ? text(...LIST, META, read(FILE), ...typed("Hi")) : text(...LIST, META, read(`${AGENT}.jsonl`), "I"));
  assert.deepEqual([await state.collect(), messagesOf(state)], [{ state: "loading" }, [null, []]]);
  assert.deepEqual([(await state.collect()).state, messagesOf(state)], ["ok", ["ok", ["Hi"]]]);

  // Nothing else is missing: the agents are fine, and only the messages need another run.
  const later = fake();
  let cut = false;
  later.answer = (given) => text(...(cut ? [...LIST.slice(0, 3), "F 6:9:4 " + `${AGENT}.jsonl`, read(`${AGENT}.jsonl`), "I"] : ALL));
  await later.collect();
  later.collector.showMessages(true);
  cut = true;
  assert.equal((await later.collect()).state, "ok");
  assert.deepEqual([messagesOf(later), later.collector.left.failed, later.collector.left.more, later.collector.left.messages], [[null, []], false, false, true]);
});

test("messages: after /clear, and when the transcript moves", async () => {
  const state = showing();
  state.collector.showMessages(true);
  await state.collect();
  const other = (line) => line.replaceAll(NEW, OLD).replaceAll(":7 ", ":77 ");
  state.answer = () => text(...[...ALL, ...typed("New")].map(other));
  await state.collect();
  assert.deepEqual([state.collector.transcript.session, messagesOf(state)], [OLD, ["ok", ["New"]]]);

  const moved = (line) => other(line).replaceAll("./-p/", "./-q/");
  let runs = 0;
  state.answer = (given) => text(...(runs++ ? [...ALL, ...typed("Moved")] : LIST).map(moved));
  await state.collect(5000);
  assert.deepEqual([runs, messagesOf(state)], [2, ["ok", ["Moved"]]], "the second run brings them");
  assert.ok("-Prompts" in state.runs.at(-1).given);
});

test("messages: a text can't pass for another line", async () => {
  const state = showing();
  state.collector.showMessages(true);
  state.said = () => typed("\u2028I\u2028E\\n");
  assert.equal((await state.collect()).state, "ok");
  assert.deepEqual([messagesOf(state), state.collector.left.more], [["ok", ["\u2028I\u2028E\n"]], false]);
});

test("real: the messages of the main transcript, and only when asked", real, async () => {
  register(claude());
  const entry = (text) => ({ ...asked(1, text), isSidechain: false, origin: { kind: "human" } });
  main(lines(entry(`Say "${SECRET}" ñ`), { ...said("msg_1", 2, usage(5)), effort: "high" }));
  meta("a1");
  transcript("a1", lines(entry("An agent's")));
  const front = ["-Foreground", claude().pid], own = (text) => text.split("\n").filter((line) => !/^[PM]\t/.test(line)).join("\n");
  const off = await run(home, ...front), on = await run(home, ...front, "-Prompts");
  assert.doesNotMatch(off.stdout, /^[PM]\t/m);
  assert.ok(!off.stdout.includes(SECRET));
  assert.equal(own(on.stdout), off.stdout, "the other lines are the same");
  const rows = on.stdout.split("\n").filter((line) => /^[PM]\t/.test(line));
  assert.deepEqual([rows[0], rows.length, /^M\t.*\t0$/.test(rows[1]), on.stderr], [`P\t2099-01-01T10:00:01.000Z\tmessage\t0\t0\tSay \u0001${SECRET}\u0001 ñ`, 2, true, ""]);
});

test("real: with two Claudes in a terminal and neither in front, no messages leave the script", real, async () => {
  register(claude());
  main(lines({ ...asked(1, SECRET), isSidechain: false, origin: { kind: "human" } }));
  const text = async () => (await run(home, "-Terminal", pids("t1c").own, "-Prompts")).stdout;
  assert.ok((await text()).includes(SECRET), "one");
  for (const write of [() => register(print(), { sessionId: SIDE, startedAt: START + 1 }), () => register(print(), { sessionId: SIDE, entrypoint: undefined })]) {
    write();
    const two = await text();
    assert.ok(!two.includes(SECRET) && !/^[PM]\t/m.test(two) && /^T\t/m.test(two), "the agents are read");
  }
  register(print(), { sessionId: SIDE, entrypoint: "sdk-cli" });
  assert.ok((await text()).includes(SECRET), "claude -p");
});

test("the script can be read by PowerShell 5.1 and by anyone, and does nothing a virus would", () => {
  const script = readFileSync(fileURLToPath(new URL("../mods/subagents/reader.ps1", import.meta.url)), "latin1");
  assert.match(script, /^[\x20-\x7e\r\n]+$/, "only ASCII");
  for (const word of ["Add-Type", "EncodedCommand", "FromBase64", "Invoke-", "iex", "DllImport", "Net.WebClient", "http", "Start-Process", "WriteAll", "Delete\\(", "pidDomain", "GetEnvironment", "\\$env:", "CommandLine"]) assert.doesNotMatch(script, new RegExp(word, "i"));
});

// --- The session.

const collectFrom = (front, own) => new Collector({ reader: new Reader({ exec, home, pids: () => ({ foreground: front, own }) }) }).collect("t1c");

test("real: the Claude in front, or any above which the terminal is", real, async () => {
  write("projects/.keep", "");
  register(claude());
  const { own } = pids("t1c");
  assert.equal((await collectFrom(claude().pid, undefined)).session.id, NEW, "in front, though the terminal's own process isn't known");
  assert.equal((await collectFrom(own, own)).session.id, NEW, "behind a shell");
  assert.equal((await collectFrom(undefined, own)).session.id, NEW);
  assert.equal((await collectFrom(claude().pid, claude().pid)).session.id, NEW, "the terminal started Claude itself");
  assert.equal((await collectFrom(pids("t2").foreground, pids("t2").own)).state, "none", "another terminal");
  register(print(), { sessionId: SIDE, entrypoint: "sdk-cli" });
  assert.equal((await collectFrom(print().pid, own)).session.id, NEW, "claude -p is in front");
});

test("real: a process that took the number of a closed Claude isn't it", real, async () => {
  write("projects/.keep", "");
  const { own } = pids("t1c"), before = Date.now() - 3600e3;
  register(claude(), { startedAt: before });
  assert.equal((await collectFrom(claude().pid, own)).state, "none");
  assert.equal((await collectFrom(own, own)).state, "none");
  register(claude(), { startedAt: Date.now() });
  assert.equal((await collectFrom(claude().pid, own)).session.id, NEW);
  const gone = await startTerminal(1);
  register(gone.children[0]);
  gone.stop();
  assert.equal((await collectFrom(gone.children[0].pid, gone.pid)).state, "none", "it ended and left its file");
});

// --- Files.

test("real: files that are being written, renamed and deleted", real, async () => {
  register(claude());
  const line = lines(said("msg_1", 1, usage(1))), big = lines({ type: "attachment", text: "x".repeat(500) }).repeat(40000);
  const file = main(line + big);
  for (const id of ["a1", "a2", "a3"]) { meta(id); transcript(id, line + big); }
  const at = (id) => join(home, ".claude", folder(NEW), "subagents", `agent-${id}.jsonl`);
  let running = true, steps = 0;
  const reading = run(home, "-Foreground", claude().pid).finally(() => { running = false; });
  while (running) { // None of these may fail because the script has the file open.
    appendFileSync(file, line);
    renameSync(at("a1"), at("a4"));
    renameSync(at("a4"), at("a1"));
    if (steps === 10) unlinkSync(at("a2"));
    steps++;
    await sleep(20);
  }
  const { code, stdout, stderr } = await reading;
  assert.deepEqual([code, stderr, steps > 10], [0, "", true]);
  assert.match(stdout, new RegExp(`^T\\t\\./${markOf(join(home, ".claude/projects", PROJECT))}/${NEW}.jsonl\\t.*\\tclaude-a\\t\\t1\\t0$`, "m"));
});

test("real: the size of a file that stays open is the current one", real, async () => {
  register(claude());
  const line = lines(said("msg_1", 1, usage(1))), open = openSync(main(line), "a"), c = collector();
  try {
    for (let n = 2; n < 6; n++) {
      writeSync(open, lines(said(`msg_${n}`, n, usage(1))));
      assert.deepEqual((await c.collect("t1c")).main.models, { "claude-a": tokens(n) });
    }
  } finally { closeSync(open); }
});

test("real: paths over 260 characters, with accents, emoji, spaces and quotes", real, async () => {
  const deep = join(home, ...Array(6).fill(`it's [a] ñ 😀 ${"x".repeat(50)}`));
  mkdirSync(join(deep, ".claude"), { recursive: true });
  const move = () => renameSync(join(home, ".claude"), join(deep, ".claude"));
  rmSync(join(deep, ".claude"), { recursive: true });
  register(claude());
  mkdirSync(join(deep, "repo/.git"), { recursive: true });
  writeFileSync(join(deep, "repo/.git/HEAD"), "ref: refs/heads/ñ/😀\n");
  mkdirSync(join(deep, "wt"));
  writeFileSync(join(deep, "wt/.git"), "gitdir: ../repo/.git\n");
  main(lines({ ...asked(1, "Go"), cwd: join(deep, "repo") }, said("msg_1", 1, usage(1))));
  meta("a1", { description: "ñ 😀 中文 \ud83d" }); // Windows turns half an emoji into a replacement character.
  transcript("a1", lines({ ...said("msg_1", 1, usage(2), tool("Read", { file_path: join(deep, "ñ 😀.md") })), cwd: join(deep, "wt") }));
  move();
  assert.ok(join(deep, ".claude").length > 300);
  const { main: root, agents: [agent] } = await new Collector({ reader: new Reader({ exec, home: deep }) }).collect("t1c");
  assert.deepEqual([root.models, root.branch], [{ "claude-a": tokens(1) }, "ñ/😀"]);
  assert.deepEqual([agent.task, agent.models, agent.tool.file, agent.branch], ["ñ 😀 中文 \ufffd", { "claude-a": tokens(2) }, "ñ 😀.md", "ñ/😀"]);
});

test("real: folders and files behind links", real, async () => {
  register(claude());
  const file = main(lines(said("msg_1", 1, usage(1))));
  meta("a1");
  transcript("a1", lines(said("msg_2", 1, usage(2))));
  for (const type of ["junction", "dir"]) {
    const linked = join(home, type);
    mkdirSync(linked);
    symlinkSync(join(home, ".claude"), join(linked, ".claude"), type);
    const result = await new Collector({ reader: new Reader({ exec, home: linked }) }).collect("t1c");
    assert.deepEqual([result.main.models, result.agents[0].models], [{ "claude-a": tokens(1) }, { "claude-a": tokens(2) }], type);
  }
  renameSync(file, join(home, "elsewhere.jsonl"));
  symlinkSync(join(home, "elsewhere.jsonl"), file, "file");
  const c = collector();
  assert.deepEqual((await c.collect("t1c")).main.models, { "claude-a": tokens(1) });
  appendFileSync(join(home, "elsewhere.jsonl"), lines(said("msg_3", 2, usage(4))));
  assert.deepEqual((await c.collect("t1c")).main.models, { "claude-a": tokens(5) }, "a link to a file that grew");
});

const stampOf = async (path) => (await run(home, "-Foreground", claude().pid)).stdout.split("\n").find((line) => line.startsWith("F ") && line.endsWith(path)).split(" ")[1].split(":");

test("real: a file keeps its identity while it grows, and another one has its own", real, async () => {
  register(claude());
  const content = lines(said("msg_1", 1, usage(1))), file = main(content), path = `${NEW}.jsonl`;
  const [, , before] = await stampOf(path);
  appendFileSync(file, content);
  assert.equal((await stampOf(path))[2], before);
  unlinkSync(file);
  await sleep(16000); // Until then, Windows gives a new file the creation time of the one that had its name.
  main(content);
  assert.notEqual((await stampOf(path))[2], before);
});

test("real: a meta.json that didn't change isn't read again", real, async () => {
  register(claude());
  const put = (description) => { const file = meta("a1", { description }); utimesSync(file, START / 1000, START / 1000); };
  main(lines(asked(1, "Go"))); // Every session with agents has one. What is known counts only with it.
  put("one");
  const c = collector(), task = async () => (await c.collect("t1c")).agents[0].task;
  assert.equal(await task(), "one");
  put("two"); // With the same size and time.
  assert.equal(await task(), "one");
  put("three");
  assert.equal(await task(), "three");
  put("four!");
  utimesSync(join(home, ".claude", folder(NEW), "subagents/agent-a1.meta.json"), Date.now() / 1000, Date.now() / 1000);
  assert.equal(await task(), "four!");
});

test("real: project folders made at the same moment aren't mixed up", real, async () => {
  register(claude());
  main(lines(said("msg_1", 1, usage(5))));
  for (const [project, seconds, description] of [["-a", 100, "Old"], ["-b", 300, "New"], ["-c", 200, "Older"]]) {
    const base = `${folder(NEW, project)}/subagents/agent-a1`;
    for (const file of [write(`${base}.jsonl`, lines(said("msg_2", 1, usage(seconds)))), write(`${base}.meta.json`, JSON.stringify({ agentType: "Explore", description }))]) utimesSync(file, START / 1000 + seconds, START / 1000 + seconds);
  }
  execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "foreach ($folder in [IO.Directory]::GetDirectories($env:PROJECTS)) { [IO.Directory]::SetCreationTimeUtc($folder, [DateTime]::new(2026, 1, 1)) }"],
    { env: { ...process.env, PROJECTS: join(home, ".claude/projects") } });
  assert.equal(new Set(["-a", "-b", "-c", PROJECT].map((name) => markOf(join(home, ".claude/projects", name)))).size, 1);
  const c = collector();
  for (let n = 0; n < 2; n++) {
    const { agents: [agent], main: { models } } = await c.collect("t1c");
    assert.deepEqual([agent.task, agent.models, models], ["New", { "claude-a": tokens(300) }, { "claude-a": tokens(5) }]);
  }
});

test("real: a session with 300 agents", real, async () => {
  register(claude());
  main(lines(said("msg_1", 1, usage(1))));
  for (let n = 0; n < 300; n++) {
    utimesSync(meta(hex(n), { finished: n % 2 === 0 }), START / 1000, START / 1000);
    transcript(hex(n), lines(said(`msg_${n}`, 1, usage(n))));
  }
  const c = collector(), first = await c.collect("t1c");
  assert.equal(first.agents.length, 300);
  assert.equal(first.agents.reduce((sum, agent) => sum + agent.models["claude-a"].output, 0), 299 * 150);
  calls.length = 0;
  transcript(hex(7), lines(said("msg_x", 2, usage(1000))));
  const next = await c.collect("t1c");
  assert.equal(next.agents.find(({ id }) => id === hex(7)).models["claude-a"].output, 1000);
  assert.deepEqual(calls, ["list", [`./${PROJECT}/${NEW}/subagents/agent-${hex(7)}.jsonl`]], "only the one that changed is read again");
  assert.ok(!outputs.at(-1).includes("\nA\t"), "and no meta.json");
});

test("real: a run stops before its time is over, and keeps what it read", real, async () => {
  register(claude());
  main(lines(said("msg_1", 1, usage(1)), said("msg_2", 1, usage(1))));
  meta("a1");
  transcript("a1", lines(said("msg_3", 1, usage(2))));
  let hurry = true;
  const c = collector({ exec: (command, args, options) => exec(command, args.map((arg, i) => (hurry && args[i - 1] === "-Budget" ? "1" : arg)), options) });
  assert.deepEqual(await c.collect("t1c"), { state: "loading" });
  assert.deepEqual(calls, ["list", [`./${PROJECT}/${NEW}/subagents/agent-a1.jsonl`]], "the smallest first");
  hurry = false;
  assert.equal((await c.collect("t1c")).state, "ok");
  assert.deepEqual(calls.slice(2), ["list", [`./${PROJECT}/${NEW}.jsonl`]]);
});

test("real: the time that PowerShell takes to start counts, so a run ends before it's stopped", real, async () => {
  register(claude());
  main(lines(said("msg_1", 1, usage(1)), said("msg_2", 1, usage(1))));
  meta("a1");
  transcript("a1", lines(said("msg_3", 1, usage(2))));
  // As a slow start: the process exists for 4 s before it gets to the script.
  const after = async (budget) => (await exec(POWERSHELL, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-Command",
    `[Threading.Thread]::Sleep(4000); & '${SCRIPT.replaceAll("'", "''")}' -Foreground ${claude().pid} -Budget ${budget} -UserHome '${home.replaceAll("'", "''")}'`], { timeout: 120000 })).stdout.split("\n").filter((line) => /^[TI]/.test(line)).length;
  assert.equal(await after(120000), 2, "both transcripts");
  assert.equal(await after(4000), 2, "one, and that there was no time for the other");
  assert.match(outputs.at(-1), /^I$/m);
});

test("real: what a run had no time for goes first in the next one, though a smaller file changed", real, async () => {
  register(claude());
  main(lines(said("msg_1", 1, usage(1)), said("msg_2", 1, usage(1))));
  meta("a1");
  const write = (output) => transcript("a1", lines(said("msg_3", 1, usage(output))));
  write(2);
  const c = collector({ exec: (command, args, options) => exec(command, args.map((arg, i) => (args[i - 1] === "-Budget" ? "1" : arg)), options) });
  assert.deepEqual(await c.collect("t1c"), { state: "loading" });
  write(30);
  const { state, main: { models }, agents: [agent] } = await c.collect("t1c");
  assert.deepEqual([state, models["claude-a"].output, agent.models["claude-a"].output], ["ok", 2, 2], "the agent's change waits");
  assert.equal((await c.collect("t1c")).agents[0].models["claude-a"].output, 30);
});

/** Gives files the same creation time, as those often have that are made right after each other. */
const sameMoment = (files) => execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "foreach ($file in $env:FILES.Split('|')) { [IO.File]::SetCreationTimeUtc($file, [DateTime]::new(2026, 1, 1)) }"],
  { env: { ...process.env, FILES: files.join("|") } });

test("real: what a run had no time for goes first in the next one, though a smaller file was made at the same moment", real, async () => {
  register(claude());
  const files = [main(lines(said("msg_1", 1, usage(1)), said("msg_2", 1, usage(1)))), transcript("a1", lines(said("msg_3", 1, usage(2))))];
  meta("a1");
  sameMoment(files);
  assert.equal(markOf(files[0]), markOf(files[1]));
  const c = collector({ exec: (command, args, options) => exec(command, args.map((arg, i) => (args[i - 1] === "-Budget" ? "1" : arg)), options) });
  assert.deepEqual(await c.collect("t1c"), { state: "loading" });
  transcript("a1", lines(said("msg_3", 1, usage(30))));
  assert.equal((await c.collect("t1c")).state, "ok");
  assert.deepEqual(calls.slice(2), ["list", [`./${PROJECT}/${NEW}.jsonl`]]);
});

test("real: an agent with the same mark, size and time as one that was read is read too", real, async () => {
  register(claude());
  const files = ["a1", "a2"].map((id) => { meta(id); return transcript(id, lines(said("msg_2", 1, usage(5)))); });
  main(lines(said("msg_1", 1, usage(1)), said("msg_2", 1, usage(1))));
  sameMoment(files);
  const now = Date.now() / 1000;
  for (const file of files) utimesSync(file, now, now);
  let runs = 0; // The first two have time for one file each.
  const c = collector({ exec: (command, args, options) => exec(command, args.map((arg, i) => (args[i - 1] === "-Budget" && ++runs < 3 ? "1" : arg)), options) });
  for (let n = 0; n < 2; n++) assert.deepEqual(await c.collect("t1c"), { state: "loading" });
  const { state, agents } = await c.collect("t1c");
  assert.deepEqual([state, ...agents.map(({ models }) => models)], ["ok", { "claude-a": tokens(5) }, { "claude-a": tokens(5) }]);
});

// --- Branches, in the run that reads everything else.

const repo = (path, branch) => { mkdirSync(join(home, path, ".git"), { recursive: true }); writeFileSync(join(home, path, ".git/HEAD"), `ref: refs/heads/${branch}\n`); return join(home, path); };
/** A main session in one folder and an agent in another: what the run says about each, as [code, name]. */
async function look(one, two) {
  register(claude());
  main(lines({ ...asked(1, "Go"), cwd: one }));
  meta("a1");
  transcript("a1", lines({ ...asked(1, "Go"), cwd: two }));
  const { stdout, stderr } = await run(home, "-Foreground", claude().pid);
  assert.equal(stderr, "");
  const rows = stdout.split("\n").filter((line) => line.startsWith("B\t")).map((line) => line.split("\t").slice(2));
  return { rows, stdout };
}

test("real: branches of several agents in one run, with every way to write a worktree's folder", real, async () => {
  const one = repo("one", "main");
  repo("one/.git/worktrees/wt", "x");
  for (const [name, to] of Object.entries({ back: join(home, "one", ".git"), slash: join(home, "one", ".git").replaceAll("\\", "/"), relative: "../one/.git", drive: join(home, "one", ".git").slice(2).replaceAll("\\", "/") })) {
    mkdirSync(join(home, name));
    writeFileSync(join(home, name, ".git"), `gitdir: ${to}\n`);
    assert.deepEqual((await look(one, join(home, name))).rows, [["0", "main"], ["0", "main"]], name);
  }
  assert.deepEqual((await look(one.replaceAll("\\", "/"), join(home, "one", "gone"))).rows, [["0", "main"], ["0", ""]]);
});

test("real: a branch changes though nothing else does", real, async () => {
  let now = Date.now();
  const at = repo("one", "main"), c = collector({ now: () => now });
  register(claude());
  main(lines({ ...asked(1, "Go"), cwd: at }));
  const branch = async () => (await c.collect("t1c")).main.branch;
  assert.equal(await branch(), "main");
  repo("one", "next");
  now += 29000;
  assert.equal(await branch(), "main");
  now += 1000;
  assert.equal(await branch(), "next");
});

// An address that nobody has: Windows waits 21 s for an answer. But it remembers that for a while, and then says no at
// once, so each look has to get another address.
let addresses = 0;
const silent = () => `\\\\192.0.2.${++addresses}\\share`;
const noWait = (usual) => usual + 10000; // For areSoon().
test("real: a network folder that doesn't answer doesn't hold up the rest", real, async () => {
  const one = repo("one", "main");
  await areSoon({ small: () => look(one, one), away: async () => assert.deepEqual((await look(one, `${silent()}\\app`)).rows, [["0", "main"], ["6", ""]]) }, noWait);

  // The same through the collector: its own run is stopped, and only that branch is missing.
  const result = await collector({ limits: "branches" }).collect("t1c");
  assert.deepEqual([result.state, result.main.branch, result.agents[0].branch], ["ok", "main", null]);
  assert.equal(lookups.length, 1);
  assert.equal(await Promise.race([lookups[0], "still looking"]), "still looking", "nothing waits for it");
  assert.equal((await lookups[0]).stdout, "", "it was stopped before Windows gave up");
});

test("real: a repo can't send the user to another computer", real, async () => {
  const one = repo("one", "main");
  mkdirSync(join(home, "trap"));
  const to = { "another computer": () => `${silent()}\\x`, "the same with slashes": () => `${silent()}\\x`.replaceAll("\\", "/"), "a pipe": () => "\\\\.\\pipe\\x" };
  await areSoon({ small: () => look(one, one), ...Object.fromEntries(Object.entries(to).map(([name, path]) => [name, async () => {
    writeFileSync(join(home, "trap/.git"), `gitdir: ${path()}\n`);
    assert.deepEqual((await look(one, join(home, "trap"))).rows, [["0", "main"], ["0", ""]], name);
  }])) }, noWait);
});

test("real: no link in a repo leads to another computer", real, async () => {
  const one = repo("one", "main"), at = (...parts) => join(home, "trap", ...parts);
  let nobody;
  const traps = {
    ".git is a link to a folder": () => symlinkSync(`${nobody}\\x`, at(".git"), "dir"),
    ".git is a link to a file": () => symlinkSync(`${nobody}\\x`, at(".git"), "file"),
    ".git is a link to a link": () => symlinkSync(join(home, "away"), at(".git"), "dir"),
    "HEAD is a link": () => { mkdirSync(at(".git")); symlinkSync(`${nobody}\\HEAD`, at(".git/HEAD"), "file"); },
    "gitdir: goes through a link": () => writeFileSync(at(".git"), `gitdir: ${join(home, "away", "x")}\n`),
    "gitdir: goes through a relative path to a link": () => writeFileSync(at(".git"), "gitdir: ../away/x\n"),
    "gitdir: goes through a junction to a link": () => writeFileSync(at(".git"), `gitdir: ${join(home, "hidden", "x")}\n`),
    "gitdir: leads to a HEAD that is a link": () => { mkdirSync(at("data")); symlinkSync(`${nobody}\\HEAD`, at("data/HEAD"), "file"); writeFileSync(at(".git"), "gitdir: data\n"); },
  };
  const lay = async (name) => {
    for (const path of ["trap", "away", "hidden"]) rmSync(join(home, path), { recursive: true, force: true });
    nobody = silent();
    // A folder that links to the network in the middle of the way, and one that a junction hides.
    symlinkSync(nobody, join(home, "away"), "dir");
    symlinkSync(join(home, "away"), join(home, "hidden"), "junction");
    mkdirSync(at());
    traps[name]();
    assert.deepEqual((await look(one, at())).rows, [["0", "main"], ["0", ""]], name);
  };
  await areSoon({ small: () => look(one, one), ...Object.fromEntries(Object.keys(traps).map((name) => [name, () => lay(name)])) }, noWait);
  for (const name of Object.keys(traps)) {
    await lay(name);
    let now = Date.now();
    const c = collector({ now: () => now });
    for (let i = 0; i < 3; i++) { assert.equal((await c.collect("t1c")).agents[0].branch, null, name); now += 1000; }
    assert.equal(lookups.length, 0, `${name}: nothing is looked up apart`);
  }
});

test("real: links in a repo that stay on this computer work", real, async () => {
  const one = repo("one", "main");
  for (const [name, type] of [["by-link", "dir"], ["by-junction", "junction"]]) {
    mkdirSync(join(home, name));
    symlinkSync(join(one, ".git"), join(home, name, ".git"), type);
    assert.deepEqual((await look(one, join(home, name))).rows[1], ["0", "main"], name);
  }
  symlinkSync(one, join(home, "to-one"), "dir");
  mkdirSync(join(home, "worktree"));
  writeFileSync(join(home, "worktree/.git"), "gitdir: ../to-one/.git\n");
  assert.deepEqual((await look(one, join(home, "worktree"))).rows[1], ["0", "main"], "gitdir: through a link");
});

test("real: a .git file or a HEAD that is only in the cloud is looked up apart", real, async () => {
  const one = repo("one", "main");
  mkdirSync(join(home, "wt"));
  writeFileSync(join(home, "wt/.git"), "gitdir: ../one/.git\n");
  const offline = (path, sign) => execFileSync("attrib", [`${sign}O`, join(home, path)]);
  for (const path of ["wt/.git", "one/.git/HEAD"]) {
    offline(path, "+");
    assert.deepEqual((await look(home, join(home, "wt"))).rows[1], ["6", ""], path);
    offline(path, "-");
  }
  assert.deepEqual((await look(one, join(home, "wt"))).rows[1], ["0", "main"]);
});

test("real: a folder behind a link is looked up apart, and one behind a junction isn't", real, async () => {
  const one = repo("one", "main");
  symlinkSync(one, join(home, "link"), "dir");
  symlinkSync(one, join(home, "junction"), "junction");
  assert.deepEqual((await look(join(home, "junction"), join(home, "link"))).rows, [["0", "main"], ["6", ""]]);
  const c = collector();
  await c.collect("t1c");
  await Promise.all(lookups);
  await sleep(0);
  assert.equal((await c.collect("t1c")).agents[0].branch, "main");
});

// It gives this PC a new drive for a moment, so only on GitHub.
test("real: a drive that is a shared folder is looked up apart", { skip: real.skip || (process.env.GITHUB_ACTIONS !== "true" && "only on GitHub") }, async () => {
  const one = repo("one", "main"), share = `\\\\localhost\\${one[0]}$`;
  execFileSync("net", ["use", "Q:", share], { stdio: "ignore" });
  try {
    const { rows } = await look(`${share}${one.slice(2)}`, `Q:${one.slice(2)}`);
    assert.deepEqual(rows, [["6", ""], ["6", ""]]);
    const apart = async (path) => (await run(home, "-Foreground", claude().pid, "-Branch", markOf(join(home, ".claude/projects", PROJECT, path)))).stdout;
    assert.match(await apart(`${NEW}/subagents/agent-a1.jsonl`), /\t0\tmain\n$/);
    assert.match(await apart(`${NEW}.jsonl`), /\t0\tmain\n$/);
  } finally { execFileSync("net", ["use", "Q:", "/delete", "/y"], { stdio: "ignore" }); }
});

// Windows itself can follow all of these, so a reader that did would say "main". They use the folder that Windows shares
// of each drive with administrators, and other names of the drive, so only on GitHub. Other tools set CI too, also on
// someone's own PC.
const inCI = { skip: real.skip || (process.env.GITHUB_ACTIONS !== "true" && "only on GitHub") };
const volumeOf = (path) => execFileSync("mountvol", [path.slice(0, 3), "/L"], { encoding: "utf8" }).trim(); // \\?\Volume{...}\
const sharedAs = (path) => `\\\\localhost\\${path[0]}$${path.slice(2)}`;

test("real: a junction doesn't hide where it leads", inCI, async () => {
  const one = repo("one", "main"), wt = join(home, "wt");
  mkdirSync(wt);
  symlinkSync(sharedAs(one), join(home, "away"), "dir");
  const hidden = {
    "a link to another computer": join(home, "away"),
    "a folder of a disk by its number": volumeOf(one) + one.slice(3),
    "a folder by Windows' inner name": `\\\\?\\GLOBALROOT\\GLOBAL??\\${one}`,
  };
  for (const [i, [name, to]] of Object.entries(hidden).entries()) {
    const junction = join(home, `hidden${i}`);
    symlinkSync(to, junction, "junction");
    assert.equal(readFileSync(join(junction, ".git/HEAD"), "utf8"), "ref: refs/heads/main\n", `${name}: Windows follows it`);
    writeFileSync(join(wt, ".git"), `gitdir: ${join(junction, ".git")}\n`);
    assert.deepEqual((await look(one, wt)).rows, [["0", "main"], ["0", ""]], name);
    // The working folder itself may be there, as the agent already is.
    assert.deepEqual((await look(one, junction)).rows, [["0", "main"], ["6", ""]], `${name}: a working folder`);
  }
});

test("real: in a working folder on the network, a repo's junction isn't followed", inCI, async () => {
  const one = repo("one", "main"), wt = join(home, "wt");
  symlinkSync(one, join(home, "to-one"), "junction");
  mkdirSync(wt);
  for (const [name, branch] of [["one", "main"], ["to-one", ""]]) {
    const to = sharedAs(join(home, name, ".git"));
    assert.equal(readFileSync(join(to, "HEAD"), "utf8"), "ref: refs/heads/main\n", `${name}: Windows follows it`);
    writeFileSync(join(wt, ".git"), `gitdir: ${to}\n`);
    await look(one, sharedAs(wt));
    const { stdout } = await run(home, "-Foreground", claude().pid, "-Branch", markOf(join(home, ".claude/projects", PROJECT, NEW, "subagents/agent-a1.jsonl")));
    assert.ok(stdout.endsWith(`\t0\t${branch}\n`), name);
  }
});

test("real: a whole disk in a folder is like any other folder", inCI, async () => {
  // Not in the test's own folder, which is deleted with all that is in it: until /D works, that is the whole disk. For the
  // same reason this folder is only ever removed empty, and stays there if /D fails.
  const one = repo("one", "main"), wt = join(home, "wt"), disk = mkdtempSync(join(tmpdir(), "subagents-disk-"));
  mkdirSync(wt);
  execFileSync("mountvol", [disk, volumeOf(one)]);
  try {
    const there = join(disk, one.slice(3));
    writeFileSync(join(wt, ".git"), `gitdir: ${join(there, ".git")}\n`);
    assert.deepEqual((await look(there, wt)).rows, [["0", "main"], ["0", "main"]]);
  } finally {
    execFileSync("mountvol", [disk, "/D"]);
    rmdirSync(disk);
  }
});

// --- Whether it can run, and what comes out. With each Windows policy: windows/policies.js.

test("real: a script marked as downloaded says so, until it's unblocked", real, async () => {
  write("projects/.keep", "");
  register(claude());
  mkdirSync(join(home, "it's a mod"));
  const script = join(home, "it's a mod", "reader.ps1");
  copyFileSync(SCRIPT, script);
  const reader = new Reader({ exec, home, script }), c = new Collector({ reader });
  assert.deepEqual([(await c.collect("t1c")).state, reader.problem], ["empty", null]);
  writeFileSync(`${script}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n");
  await c.collect("t1c");
  assert.equal(reader.problem, "marked");
  execFileSync(POWERSHELL, ["-NoProfile", "-Command", "Unblock-File -LiteralPath .\\reader.ps1"], { cwd: join(home, "it's a mod"), env: { ...process.env, PSModulePath: "" } });
  assert.deepEqual([(await c.collect("t1c")).state, reader.problem], ["empty", null]);
  writeFileSync(script, "if (");
  await c.collect("t1c");
  assert.equal(reader.problem, "failed", "a damaged one");
  rmSync(script);
  await c.collect("t1c");
  assert.equal(reader.problem, "failed", "a missing one");
});

test("real: it works when PowerShell 7 started Herdr", real, async () => {
  write("projects/.keep", "");
  register(claude());
  const env = { ...process.env, PSModulePath: `C:\\Program Files\\PowerShell\\7\\Modules;${process.env.PSModulePath}` };
  const c = collector({ exec: (command, args, options) => exec(command, args, { ...options, env }) });
  assert.equal((await c.collect("t1c")).state, "empty");
});

test("real: no prompt, folder, computer or user name leaves the script", real, async () => {
  const at = join(home, SECRET), project = at.replace(/[^A-Za-z0-9]/g, "-"); // As Claude Code names it, with the whole path.
  const words = [SECRET, home, project, hostname(), userInfo().username, "pidDomain", "prompt"];
  mkdirSync(at);
  register(claude(), { cwd: at, name: SECRET, pidDomain: `win32:${hostname()}`, procStart: SECRET });
  register(print(), { cwd: at, sessionId: SIDE, pidDomain: `win32:${hostname()}` });
  write(`${folder(NEW, project)}.jsonl`, lines({ ...asked(1, `prompt ${SECRET}`), cwd: at }, { ...said("msg_1", 2, usage(1), tool("Bash", { command: SECRET, file_path: SECRET })), cwd: at }));
  write(`${folder(NEW, project)}/subagents/agent-a1.meta.json`, JSON.stringify({ agentType: "Explore", description: "Task", worktreePath: at }));
  const file = write(`${folder(NEW, project)}/subagents/agent-a1.jsonl`, lines({ ...said("msg_2", 2, usage(1), tool("Edit", { file_path: join(at, "a.js") })), cwd: `${silent()}\\${SECRET}` }));
  const all = [], see = async (...args) => { const { code, stdout, stderr } = await run(home, ...args); all.push(stdout + stderr); return code; };
  const { own } = pids("t1c"), front = ["-Foreground", claude().pid, "-Terminal", own];
  assert.equal(await see(...front), 0);
  assert.equal(await see("-Terminal", own), 0);
  for (const bad of [`gitdir: ${silent()}\\${SECRET}`, `gitdir: /${SECRET}`, SECRET]) {
    writeFileSync(join(at, ".git"), bad);
    assert.equal(await see(...front), 0);
    assert.equal(await see(...front, "-Branch", markOf(join(home, ".claude", `${folder(NEW, project)}.jsonl`))), 0);
  }
  assert.equal(await see(...front, "-Main", SECRET, "-Again", SECRET, "-Ask", `${SECRET},${SECRET}`), 0);
  writeFileSync(file, `{"cwd":"${SECRET}`);
  write(`sessions/${claude().pid}.json`, `{"cwd":"${SECRET}`);
  assert.equal(await see(...front), 0);
  assert.equal(await see(...front, "-Budget", SECRET) !== 0, true, "a wrong argument");
  all.pop(); // PowerShell's own message repeats the argument. The panel never shows it.
  renameSync(join(home, ".claude"), join(home, "other"));
  assert.equal(await see(...front), 3);
  assert.match(all[0], /\ta\.js\t/);
  assert.equal(all[0].match(/^T\t/gm).length, 2);
  assert.ok(all.length >= 11);
  for (const output of all) for (const word of words) assert.ok(!output.toLowerCase().includes(word.toLowerCase()), word === home ? "the folder" : word);
});

// Windows writes the whole command line of each start of PowerShell in a log that other programs can read.
test("real: nothing private is in Windows' log", real, async () => {
  const since = new Date(Date.now() - 1000), word = `l0g${Date.now()}`, session = `${String(Date.now()).slice(-8)}-1111-4111-8111-111111111111`, id = `a${Date.now()}`;
  const mod = join(home, word, "mods/subagents"), at = repo(`${word}/app`, word), project = at.replace(/[^A-Za-z0-9]/g, "-");
  mkdirSync(mod, { recursive: true });
  copyFileSync(SCRIPT, join(mod, "reader.ps1"));
  symlinkSync(at, join(home, word, "link"), "dir"); // So that its branch has a run of its own.
  register(claude(), { sessionId: session });
  write(`${folder(session, project)}.jsonl`, lines({ ...asked(1, word), isSidechain: false, origin: { kind: "human" } }, { ...said("msg_1", 1, usage(1)), cwd: at }));
  const agent = (n) => `${folder(session, project)}/subagents/agent-${id}${n}`;
  for (const n of [1, 2]) {
    write(`${agent(n)}.meta.json`, JSON.stringify({ agentType: word, description: word }));
    write(`${agent(n)}.jsonl`, lines({ ...said("msg_2", 1, usage(2)), cwd: join(home, word, "link") }));
  }
  let now = Date.now();
  const c = collector({ script: join(mod, "reader.ps1"), now: () => now });
  c.showMessages(true);
  for (let i = 0; i < 4; i++) {
    assert.equal((await c.collect("t1c")).agents[0].type, word);
    write(`${agent(1)}.jsonl`, lines({ ...said("msg_2", 1, usage(3 + i)), cwd: at }));
    now += 31000;
  }
  await Promise.all(lookups);
  assert.equal(c.prompts.messages[0].text, word);
  writeFileSync(join(mod, "reader.ps1"), "if (");
  await c.collect("t1c"); // Why it failed is asked for too.
  assert.ok(lookups.length > 0);
  await sleep(2000);
  const entries = logged(since).map(({ text }) => text.toLowerCase());
  assert.ok(entries.some((text) => text.includes("reader.ps1")), "Windows does write them down");
  for (const private_ of [word, session, id, project]) assert.equal(entries.filter((text) => text.includes(private_.toLowerCase())).length, 0, private_ === project ? "the project" : private_);
});

test("real: after /clear, one run finds the new session and all its files", real, async () => {
  register(claude());
  main(lines(said("msg_1", 1, usage(1))));
  meta("a1", {}, OLD);
  const c = collector();
  await c.collect("t1c");
  register(claude(), { sessionId: OLD });
  main(lines(said("msg_2", 1, usage(2))), OLD);
  calls.length = 0;
  const result = await c.collect("t1c");
  assert.deepEqual([result.session.id, result.main.models, result.agents.length], [OLD, { "claude-a": tokens(2) }, 1]);
  assert.equal(calls.filter((call) => call === "list").length, 1);
});
