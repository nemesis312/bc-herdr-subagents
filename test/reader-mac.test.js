// What only the macOS reader can be asked: how it runs its scripts, and what the shell does in odd places. What every
// reader must do is in collect.test.js, branches.test.js and lines.test.js.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import nodeTest from "node:test";
import { Collector } from "../mods/subagents/collect.js";
import { MacReader } from "../mods/subagents/reader-mac.js";
import { BRANCH, LIST, READ } from "../mods/subagents/script.js";
import { NEW, PROJECT, SIDE, calls, home, keepsTheLastGood, lines, main, meta, outputs, register, said, tokens, transcript, usage, write } from "./made-up.js";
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
