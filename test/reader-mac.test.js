// What only the macOS reader can be asked: how it runs its scripts, and what the shell does in odd places. What every
// reader must do is in collect.test.js, branches.test.js and lines.test.js.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import nodeTest from "node:test";
import { Collector } from "../mods/subagents/collect.js";
import { MacReader } from "../mods/subagents/reader-mac.js";
import { BRANCH, LIST, PROMPTS, READ } from "../mods/subagents/script.js";
import { NEW, PROJECT, SIDE, START, calls, home, keepsTheLastGood, lines, main, meta, outputs, register, said, tokens, transcript, usage, write } from "./made-up.js";
import { claude, exec, lookUp, other, startClaudes } from "./system-mac.js";

// Windows has none of these tools, and its reader has its own file.
const test = process.platform === "win32" ? nodeTest.skip : nodeTest;
if (process.platform !== "win32") startClaudes();
const collector = ({ exec: run = exec, now } = {}) => new Collector({ reader: new MacReader({ exec: run, home, now }), now });
const withEnv = (env) => (command, args, options) => exec(command, args, { ...options, env: { ...process.env, ...env } });

test("each script gets its arguments and its time limit", async () => {
  const runs = [], file = `./-p/${NEW}.jsonl`;
  const answers = { [LIST]: `S\t${NEW}\t1\tcli\tbusy\nF 1:2:3 ${file}\n`, [READ]: `T\t${file}\t\t\t0\t\t\t\t\t\t0\n`, [BRANCH]: "main\n" };
  const c = new Collector({ now: () => 0, reader: new MacReader({ home: "/h", now: () => 0, exec: async (...run) => { runs.push(run); return { code: 0, stdout: answers[run[1][1]] }; } }) });
  assert.equal((await c.collect("t1c")).state, "empty");
  const sh = (timeout, script, ...args) => ["/bin/sh", ["-c", script, "subagents", "/h", ...args], { timeout }];
  assert.deepEqual(runs, [sh(9500, LIST, "t1c", ""), sh(9500, LIST, "t1c", NEW), sh(9500, READ, file), sh(2000, BRANCH, file)]);
});

test("what Herdr says about the terminal's processes goes to the script, if it's numbers", async () => {
  const of = async (pids) => {
    const runs = [];
    await new Collector({ reader: new MacReader({ home: "/h", pids, exec: async (_command, args) => { runs.push(args.slice(4)); return { code: 0, stdout: "" }; } }) }).collect("t1c");
    return runs[0];
  };
  assert.deepEqual(await of(() => ({ foreground: 12, own: 10 })), ["t1c", "", "12", "10"]);
  assert.deepEqual(await of(() => ({ own: 10 })), ["t1c", "", "", "10"]);
  for (const none of [undefined, () => null, () => ({}), () => ({ foreground: "1; id", own: -1 })]) assert.deepEqual(await of(none), ["t1c", ""]);
});

/** A terminal's own process with a Claude in it. */
async function startTerminal(t) {
  const code = 'const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); console.log(child.pid); setInterval(() => {}, 1000)';
  const own = spawn(process.execPath, ["-e", code], { env: { HC_TERMINAL_ID: "t1c" }, stdio: ["ignore", "pipe", "ignore"] });
  const pid = Number(await new Promise((done) => own.stdout.once("data", done)));
  t.after(() => { process.kill(pid); own.kill(); });
  return { own, inside: { pid } };
}

test("of several Claudes with this terminal's variable, the one in front counts, then one the terminal started", async (t) => {
  const { own, inside } = await startTerminal(t), typed = (text) => lines({ type: "user", message: { role: "user", content: text }, uuid: text, timestamp: "2099-01-01T10:00:00Z", origin: { kind: "human" } });
  main(typed("other"));
  main(typed("mine"), SIDE);
  // An editor started from the tab has one of its own, which is older.
  register(claude);
  register(inside, { sessionId: SIDE, startedAt: START + 1000 });
  const of = async (pids) => {
    const c = new Collector({ reader: new MacReader({ exec, home, pids: () => pids }) });
    c.showMessages(true);
    const { session } = await c.collect("t1c");
    await c.readMessages();
    return [session.id, c.prompts.state, c.prompts.messages.map(({ text }) => text)];
  };
  const mine = [SIDE, "ok", ["mine"]], unsure = [NEW, "unsure", []];
  assert.deepEqual(await of({ foreground: inside.pid, own: own.pid }), mine);
  assert.deepEqual(await of({ foreground: inside.pid }), mine);
  assert.deepEqual(await of({ foreground: own.pid, own: own.pid }), mine, "a shell in front");
  assert.deepEqual(await of({ foreground: claude.pid, own: own.pid }), [NEW, "ok", ["other"]]);
  calls.length = 0;
  for (const pids of [null, { foreground: 1 }, { foreground: own.pid, own: 999999 }, { own: process.pid }]) assert.deepEqual(await of(pids), unsure, JSON.stringify(pids));
  assert.ok(!calls.includes("messages"), "they aren't even read");
  register(inside, { sessionId: SIDE, entrypoint: "sdk-cli" });
  for (const pids of [null, { foreground: inside.pid, own: own.pid }]) assert.deepEqual(await of(pids), [NEW, "ok", ["other"]], "claude -p");
  write(`sessions/${inside.pid}.json`, "{");
  await assert.rejects(of({ foreground: inside.pid }), "the one in front is being written");
  assert.deepEqual(await of(null), unsure);
});

test("a process that took the number of a closed Claude isn't it", async () => {
  main(lines(said("msg_1", 1, usage(1))));
  for (const [startedAt, state] of [[Date.now(), "empty"], [Date.now() - 3600e3, "none"]]) for (const pids of [undefined, () => ({ foreground: claude.pid })]) {
    register(claude, { startedAt });
    assert.equal((await new Collector({ reader: new MacReader({ exec, home, pids }) }).collect("t1c")).state, state);
  }
});

test("after /clear, nothing of the former session stays when the new one can't be listed", async () => {
  register(claude);
  main(lines(said("msg_1", 1, usage(1))));
  let broken = false;
  const c = collector({ exec: (command, args, options) => (broken && args[5] === SIDE ? Promise.reject(new Error("timeout")) : exec(command, args, options)) });
  assert.equal((await c.collect("t1c")).state, "empty");
  broken = true;
  register(claude, { sessionId: SIDE });
  assert.deepEqual(await c.collect("t1c"), { state: "unreadable" });
  broken = false;
  assert.equal((await c.collect("t1c")).session.id, SIDE);
});

test("only the system's tools run", async () => {
  register(claude);
  main(lines(said("msg_1", 1, usage(1))));
  meta("a1");
  for (const name of ["ps", "tr", "grep", "awk", "stat", "tail"]) chmodSync(write(`bin/${name}`, "#!/bin/sh\nexit 1\n"), 0o755);
  const result = await collector({ exec: withEnv({ PATH: `${join(home, ".claude/bin")}:${process.env.PATH}` }) }).collect("t1c");
  assert.equal(result.agents.length, 1);
  assert.deepEqual(result.main.models, { "claude-a": tokens(1) });
});

test("the terminal comes from the environment, not from the arguments", async () => {
  write("projects/.keep", "");
  register(other, { sessionId: SIDE });
  assert.equal((await collector().collect("t1c")).state, "none", "another process that mentions this terminal");
  assert.equal((await collector().collect("t2")).session.id, SIDE);
  register(claude);
  assert.equal((await collector().collect("t1c")).session.id, NEW, "a later variable that mentions another one");
});

test("a transcript that vanishes before it's read keeps its data", async () => {
  register(claude);
  main(lines(said("msg_1", 1, usage(1))));
  meta("a1");
  const file = transcript("a1", lines(said("msg_2", 1, usage(2))));
  let vanish = false;
  const c = collector({ exec: (command, args, options) => {
    if (vanish && args[1] === READ) unlinkSync(file);
    return exec(command, args, options);
  } });
  await c.collect("t1c");
  appendFileSync(file, lines(said("msg_3", 2, usage(3))));
  vanish = true;
  assert.deepEqual((await c.collect("t1c")).agents[0].models, { "claude-a": tokens(2) });
});

test("after the clock goes back, a hung script still has its time limit", async () => {
  let now = 3600e3;
  const pending = [];
  const c = collector({ now: () => now, exec: (_command, _args, options) => new Promise((done) => pending.push({ done, options })) });
  c.collect("t1c");
  now = 0;
  pending[0].done({ code: 0, stdout: `S\t${NEW}\t1\tcli\tbusy\n`, stderr: "" });
  await new Promise((done) => setImmediate(done));
  assert.equal(pending[1].options.timeout, 9500);
});

test("one failed parallel read doesn't throw away the others", async () => {
  register(claude);
  main(lines(said("msg_1", 1, usage(1))));
  meta("a1");
  transcript("a1", lines(said("msg_2", 1, usage(2))));
  let fail = true;
  const c = collector({ exec: (command, args, options) => (fail && args[1] === READ && args.at(-1).includes("agent-a1") ? Promise.reject(new Error("timeout")) : exec(command, args, options)) });
  assert.deepEqual(await c.collect("t1c"), { state: "unreadable" });
  fail = false;
  calls.length = 0;
  assert.equal((await c.collect("t1c")).state, "ok");
  assert.deepEqual(calls, ["list", [`./${PROJECT}/${NEW}/subagents/agent-a1.jsonl`]]);
});

/** A Mac made of numbers that reads `speed` bytes per second in each of its processes, and says nothing about the files of
 *  a run that had no time for all of them, as Herdr does. `files` has the size of each, by agent or "main". */
function slowMac(files, speed = 100e6) {
  const mac = { now: 1e12, files, reads: [], version: 1, broken: null, session: NEW };
  const path = (id) => (id === "main" ? `./-p/${mac.session}.jsonl` : `./-p/${mac.session}/subagents/agent-${id}.jsonl`);
  const waits = [];
  const exec = (_command, [, script, , , ...args], { timeout }) => {
    if (script === LIST) {
      const rows = Object.entries(mac.files).flatMap(([id, size]) => [`F ${size}:${mac.version}:1 ${path(id)}`, ...(id === "main" ? [] : [`F 9:9:9 ${path(id).replace("jsonl", "meta.json")}`, `A\t${path(id).replace("jsonl", "meta.json")}\tExplore\tTask\t\t\t\t\t`])]);
      return Promise.resolve({ code: 0, stdout: [`S\t${mac.session}\t1\tcli\tidle`, ...(args[1] ? rows : []), ""].join("\n") });
    }
    if (script === BRANCH) return Promise.resolve({ code: 0, stdout: "main\n" });
    mac.reads.push(args);
    if (args.some((each) => each === mac.broken)) return Promise.reject(new Error("broken"));
    const took = args.reduce((sum, each) => sum + Object.entries(mac.files).find(([id]) => path(id) === each)[1], 0) / speed * 1000;
    return new Promise((done, fail) => waits.push({ at: mac.now + Math.min(took, timeout), end: () => (took > timeout ? fail(new Error("timeout")) :
      done({ code: 0, stdout: args.map((each) => `T\t${each}\t\t\t0\t\t\tclaude-a\thigh\t5\t0\nU\t${each}\tclaude-a\t${mac.version}\t0\t0\t0\n`).join("") })) }));
  };
  const c = new Collector({ now: () => mac.now, reader: new MacReader({ home: "/h", now: () => mac.now, exec }) });
  /** One refresh, with the clock moving to the end of each run. */
  mac.collect = async () => {
    let over = false;
    const result = c.collect("t1c").finally(() => { over = true; });
    for (;;) {
      await new Promise((done) => setImmediate(done));
      if (over) break;
      waits.sort((a, b) => a.at - b.at);
      const next = waits.shift();
      mac.now = Math.max(mac.now, next.at);
      next.end();
    }
    mac.now += 2000;
    return result;
  };
  mac.path = path;
  return mac;
}

test("a first load too big for one run says it's loading, and goes on", async () => {
  // One that takes nearly all the time on its own, and more small ones than fit behind the others.
  for (const files of [{ main: 900e6, ...Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`a${n}`, 90e6])) }, Object.fromEntries([["main", 50e6], ...Array.from({ length: 100 }, (_, n) => [`b${n}`, 80e6])])]) {
    const mac = slowMac(files), states = [];
    for (let run = 0; run < 6; run++) states.push((await mac.collect()).state);
    const loading = states.indexOf("ok");
    assert.ok(loading > 0 && states.slice(0, loading).every((state) => state === "loading") && states.slice(loading).every((state) => state === "ok"), `${states}`);
  }
});

test("a first load that gets nowhere fails, also after it got somewhere", async () => {
  const never = slowMac({ main: 2000e6 });
  for (let run = 0; run < 4; run++) assert.deepEqual(await never.collect(), { state: "unreadable" });
  const some = slowMac({ main: 2000e6, a1: 1000 }), states = [];
  for (let run = 0; run < 4; run++) {
    states.push((await some.collect()).state);
    some.files = { ...some.files, a1: some.files.a1 + 1 }; // Reading this one again isn't progress.
  }
  assert.deepEqual(states, ["loading", "unreadable", "unreadable", "unreadable"]);
});

test("a first load where a read fails for another reason isn't only loading", async () => {
  const mac = slowMac({ main: 2000e6, a1: 1000, a2: 1000 });
  mac.broken = mac.path("a1");
  assert.deepEqual(await mac.collect(), { state: "unreadable" });
});

test("only the first load is split and can be loading: afterwards a run with no time fails as ever", async () => {
  const mac = slowMac({ main: 50e6, a1: 1000 }), first = await mac.collect();
  assert.equal(first.state, "ok");
  assert.equal(mac.reads.length, 2, "one that isn't big is read as ever, one run for each group");
  mac.reads.length = 0;
  mac.files = { main: 50e6, a1: 1001, a2: 2000e6 };
  const states = [];
  for (let run = 0; run < 4; run++) states.push((await mac.collect()).state);
  assert.deepEqual(states, ["ok", "ok", "unreadable", "unreadable"]);
  assert.deepEqual(mac.reads, [[mac.path("a2")], [mac.path("a1")], ...Array(3).fill([mac.path("a2")])]);
  // After /clear, the new session has a first load of its own.
  mac.session = SIDE;
  assert.equal((await mac.collect()).state, "loading");
});

test("a program left behind ends on its own", async () => {
  const left = (script) => new Promise((done) => {
    const endless = script.replace(/awk '/, "awk 'BEGIN { while (1) x++ } ");
    assert.notEqual(endless, script);
    write("projects/-p/s.jsonl", lines({ cwd: home }));
    const started = performance.now();
    execFile("/bin/sh", ["-c", endless.replace("ulimit -t 10", "ulimit -t 1").replace("ulimit -t 2", "ulimit -t 1"), "subagents", home, "./-p/s.jsonl"], { timeout: 20000 }, (error) => done([performance.now() - started, error?.killed]));
  });
  for (const script of [BRANCH, READ]) {
    assert.match(script, /^ulimit -t \d+/m);
    const [ms, killed] = await left(script);
    assert.ok(!killed && ms < 15000, `${ms}`);
  }
});

test("CDPATH doesn't send the scripts to another folder", async () => {
  register(claude);
  main(lines(said("msg_1", 1, usage(1))));
  meta("a1");
  const good = await collector().collect("t1c");
  for (const path of ["sessions", "projects"]) mkdirSync(join(home, "other", path), { recursive: true });
  for (const CDPATH of [".", join(home, "other")]) {
    outputs.length = 0;
    assert.deepEqual(await collector({ exec: withEnv({ CDPATH }) }).collect("t1c"), good, CDPATH);
    for (const output of outputs) assert.ok(!output.includes(home));
  }
});

test("a failed read keeps the last good result until the third in a row", async () => {
  const file = main(lines(said("msg_1", 1, usage(1))));
  let broken = false;
  const c = collector({ exec: (command, args, options) => (broken && args[1] === READ ? Promise.reject(new Error("timeout")) : exec(command, args, options)) });
  const fail = () => { broken = true; appendFileSync(file, lines(said("msg_1", 1, usage(1)))); };
  await keepsTheLastGood(c, fail, () => { broken = false; register(claude); }, "read");
});

// Branch lookups.
const TRANSCRIPT = "projects/-p/session.jsonl", PATH = "./-p/session.jsonl";
const CODE = '  "key": "va\\\\lue",\n\tconst x = {"a": [1]};\n';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const put = (path, content) => write(`../${path}`, content); // Next to .claude.
/** What the script says for an agent in that folder. */
async function look(path) {
  write(TRANSCRIPT, lines({ type: "user", cwd: join(home, path) }));
  const { code, stdout, stderr } = await lookUp(home, PATH);
  assert.equal(stderr, "");
  return code || stdout.replace(/\n$/, "");
}

test("a link to a folder in a repo", async () => {
  put("repo/.git/HEAD", "ref: refs/heads/main\n");
  mkdirSync(join(home, "repo/src"));
  symlinkSync(join(home, "repo/src"), join(home, "link"));
  assert.equal(await look("link"), "main");
});

test("only regular files are read", async () => {
  for (const path of ["fifo/.git", "dir/.git/HEAD", "fifo2"]) mkdirSync(join(home, path), { recursive: true });
  execFileSync("mkfifo", [join(home, "fifo/.git/HEAD")]);
  assert.equal(await look("fifo"), "");
  assert.equal(await look("dir"), "");
  execFileSync("mkfifo", [join(home, "fifo2/.git")]);
  assert.equal(await look("fifo2"), "");
});

test("CDPATH doesn't change the folder, or add it to the branch", async () => {
  put("repo/.git/HEAD", "ref: refs/heads/main\n");
  put("other/projects/-p/session.jsonl", lines({ cwd: join(home, "none") }));
  write(TRANSCRIPT, lines({ cwd: join(home, "repo") }));
  for (const CDPATH of [".", join(home, "other")]) assert.deepEqual(await lookUp(home, PATH, { ...process.env, CDPATH }), { code: 0, stdout: "main\n", stderr: "" }, CDPATH);
});

test("a lookup stopped at any point leaves nothing running", async () => {
  // Its own process group, to find whatever it started.
  const start = async (script, ms) => {
    const child = spawn("/bin/sh", ["-c", script, "subagents", home, PATH], { detached: true, stdio: "ignore" });
    const closed = new Promise((done) => child.once("close", done));
    const group = () => execFileSync("ps", ["-A", "-o", "pid=,pgid=,stat="], { encoding: "utf8" }).trim().split("\n").map((row) => row.trim().split(/\s+/))
      .filter(([, pgid, stat]) => Number(pgid) === child.pid && !stat.startsWith("Z")).map(([pid]) => Number(pid));
    await sleep(ms);
    return { child, group, kill: () => { child.kill("SIGKILL"); return closed; } }; // Only the shell itself, not its group.
  };
  // A FIFO nobody writes to stands for a folder waiting for the user's permission.
  for (const path of ["a/.git", "b/.git/HEAD"]) {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    execFileSync("mkfifo", [join(home, path)]);
    write(TRANSCRIPT, lines({ cwd: join(home, path.split("/")[0]) }));
    const opens = BRANCH.replaceAll('[ -f "$git', '[ -e "$git');
    assert.notEqual(opens, BRANCH);
    const { child, group, kill } = await start(opens, 700);
    assert.deepEqual(group(), [child.pid], "only the shell waits");
    await kill();
    assert.deepEqual(group(), []);
  }
  // While it reads the transcript, the programs it started end on their own.
  write(TRANSCRIPT, lines({ message: { content: CODE.repeat(2e6 / CODE.length) }, cwd: home }));
  let reading = 0;
  for (const ms of [20, 60, 120, 250]) {
    const { group, kill } = await start(BRANCH, ms);
    if (group().length > 1) reading++;
    await kill();
    for (let wait = 0; wait < 1500 && group().length; wait += 50) await sleep(50);
    assert.deepEqual(group(), [], `stopped after ${ms} ms`);
  }
  assert.ok(reading > 0);
});

test("what was typed has a script and a run of its own, only while the section is on", async () => {
  const runs = [], file = `./-p/${NEW}.jsonl`, answers = { [LIST]: `S\t${NEW}\t1\tcli\tbusy\nF 1:2:3 ${file}\n`, [READ]: `T\t${file}\t\t\t0\t\t\t\t\t\t0\n`, [PROMPTS]: "P\t\tmessage\t0\t0\tHi\n" };
  const of = (on) => {
    runs.length = 0;
    const c = new Collector({ now: () => 0, reader: new MacReader({ home: "/h", now: () => 0, exec: async (...run) => { runs.push(run); return { code: 0, stdout: answers[run[1][1]] ?? "" }; } }) });
    c.showMessages(on);
    return c.collect("t1c").then((result) => c.readMessages()).then((isNew) => ({ isNew, prompts: c.prompts, all: [...runs] }));
  };
  const off = await of(false), on = await of(true);
  assert.deepEqual([off.isNew, off.prompts.messages, off.all.some(([, args]) => args[1] === PROMPTS)], [false, [], false]);
  assert.deepEqual(on.all, [...off.all, ["/bin/sh", ["-c", PROMPTS, "subagents", "/h", file], { timeout: 9500 }]], "the other runs are the same");
  assert.deepEqual([on.isNew, on.prompts.messages[0].text], [true, "Hi"]);
});

test("the other scripts don't have the lines that let text out", () => {
  for (const script of [LIST, READ, BRANCH]) for (const word of ["typed(", "queued_command", "human", "bash-input"]) assert.ok(!script.includes(word), word);
  assert.ok(PROMPTS.includes("typed(depth"));
});

test("what was typed isn't in an error, nor the path", async () => {
  const { code, stdout, stderr } = await exec("/bin/sh", ["-c", PROMPTS, "subagents", home, "./-private/x.jsonl"], { timeout: 5000 });
  assert.deepEqual([code !== 0, stdout + stderr], [true, ""]);
});

test("a program that PROMPTS leaves behind ends on its own", async () => {
  main(lines(said("msg_1", 1, usage(1))));
  const endless = PROMPTS.replace(/awk "\$@" '/, "$&BEGIN { while (1) x++ } ").replace("ulimit -t 10", "ulimit -t 1");
  const started = performance.now();
  const { code } = await exec("/bin/sh", ["-c", endless, "subagents", home, `./${PROJECT}/${NEW}.jsonl`], { timeout: 20000 });
  assert.ok(code !== 0 && performance.now() - started < 15000);
});
