// Branch lookups: the real ones in temporary folders, and when they run with a made-up clock. What only one reader can be
// asked is in its own file, such as reader-mac.test.js.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, parse } from "node:path";
import test, { afterEach, beforeEach } from "node:test";
import { Branches, branchName } from "../mods/subagents/branches.js";
import { Collector } from "../mods/subagents/collect.js";
import { buildTree } from "../mods/subagents/model.js";
import { MacReader } from "../mods/subagents/reader-mac.js";
import { BRANCH, LIST } from "../mods/subagents/script.js";
import { CANT_LOCK, NAMES, lock, lookUp, unlock } from "./system.js";

const SECRET = "s3cret-folder";
const TRANSCRIPT = "./-p/session.jsonl";

let home;
beforeEach(() => { home = realpathSync(mkdtempSync(join(tmpdir(), "subagents-"))); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

function write(path, content) {
  const file = join(home, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}
const folder = (path) => { mkdirSync(join(home, path), { recursive: true }); return join(home, path); };
const line = (entry) => JSON.stringify(entry) + "\n";
const transcript = (...content) => write(".claude/projects/-p/session.jsonl", content.join(""));
const head = (path, content = "ref: refs/heads/main\n") => write(`${path}/HEAD`, content);

const run = () => lookUp(home, TRANSCRIPT);
/** What the script says for an agent in that folder. */
async function look(path) {
  transcript(line({ type: "user", cwd: isAbsolute(path) ? path : join(home, path) }));
  const { code, stdout, stderr } = await run();
  assert.equal(stderr, "");
  return code || stdout.replace(/\n$/, "");
}
const REFUSED = 4, UNKNOWN = 5;

test("a repo, a subfolder, a submodule and a worktree", async () => {
  head("repo/.git");
  folder("repo/src/deep");
  head("repo/.git/worktrees/wt", "ref: refs/heads/fix/a-b\n");
  head("repo/.git/modules/sub", "ref: refs/heads/sub\n");
  write("wt/.git", `gitdir: ${home}/repo/.git/worktrees/wt\n`);
  folder("wt/src");
  write("wt2/.git", "gitdir: ../repo/.git/worktrees/wt\n");
  write("repo/sub/.git", "gitdir: ../.git/modules/sub");
  write("crlf/.git", "gitdir: ../repo/.git/modules/sub\r\n");
  folder("repo/empty/.git");
  const cases = { repo: "main", "repo/src/deep": "main", wt: "fix/a-b", "wt/src": "fix/a-b", wt2: "fix/a-b", "repo/sub": "sub", crlf: "sub", "repo/empty": "main" };
  for (const [path, branch] of Object.entries(cases)) assert.equal(await look(path), branch, path);
});

test("the same answer as git", { skip: !hasGit() && "no git here" }, async () => {
  const git = (...args) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", "-c", "protocol.file.allow=always", ...args], { cwd: home, stdio: "pipe", env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q", "-b", "one", "repo");
  assert.equal(await look("repo"), "one", "before the first commit");
  git("-C", "repo", "commit", "-q", "--allow-empty", "-m", "x");
  git("-C", "repo", "worktree", "add", "-q", "-b", "two/2", "../wt");
  git("-C", "repo", "submodule", "--quiet", "add", "-b", "one", join(home, "repo"), "sub");
  assert.equal(await look("wt"), "two/2");
  assert.equal(await look("repo/sub"), "one");
  git("-C", "repo", "checkout", "-q", "--detach");
  assert.equal(await look("repo"), "");
});
function hasGit() { try { execFileSync("git", ["--version"]); return true; } catch { return false; } }

test("folders with spaces, quotes, backslashes and accents", async () => {
  for (const name of NAMES) {
    head(`${name}/.git`, `ref: refs/heads/b-${name}\n`);
    assert.equal(await look(name), `b-${name}`, name);
    write(`wt-${name}/.git`, `gitdir: ../${name}/.git\n`);
    assert.equal(await look(`wt-${name}`), `b-${name}`, `worktree of ${name}`);
  }
});

test("no branch on a detached HEAD, outside a repo, with reftable, or when something is gone", async () => {
  folder("none/src");
  assert.equal(await look("none/src"), "");
  assert.equal(await look(parse(home).root), "");
  for (const [name, content] of Object.entries({ detached: `${"a1b2".repeat(10)}\n`, reftable: "ref: refs/heads/.invalid\n", tag: "ref: refs/tags/v1\n", nothing: "ref: refs/heads/\n" })) {
    head(`${name}/.git`, content);
    assert.equal(await look(name), "", name);
  }
  write("odd/.git", "something else\n");
  assert.equal(await look("odd"), "");
  assert.equal(await look("gone"), "", "a deleted folder");
  write("wt/.git", "gitdir: ../none/.git/worktrees/wt\n");
  assert.equal(await look("wt"), "", "a worktree whose data was deleted");
});

test("a folder it can't look in is a refusal, not a missing branch", { skip: CANT_LOCK }, async () => {
  head("repo/.git");
  head("repo/inner/.git");
  for (const path of ["repo/inner", "repo/inner/.git", "repo/inner/.git/HEAD"]) {
    lock(join(home, path));
    assert.equal(await look("repo/inner"), REFUSED, path);
    unlock(join(home, path));
  }
  assert.equal(await look("repo/inner"), "main");
});

test("the latest folder in the transcript, also far from its end", async () => {
  head("old/.git", "ref: refs/heads/old\n");
  head("new/.git", "ref: refs/heads/new\n");
  const cwd = (name) => line({ type: "user", cwd: join(home, name), gitBranch: "wrong" });
  const fake = line({ type: "user", message: { content: JSON.stringify({ cwd: join(home, "old") }) }, toolUseResult: { cwd: join(home, "old") } });
  const branch = async (...content) => { transcript(...content); const { code, stdout } = await run(); return code || stdout.trim(); };
  assert.equal(await branch(cwd("old"), cwd("new")), "new");
  assert.equal(await branch(cwd("new"), fake, line({ type: "mode" })), "new", "lines without one");
  assert.equal(await branch(cwd("new"), cwd("old").slice(0, -5)), "new", "a half-written line");
  assert.equal(await branch(cwd("new"), line({ type: "x", text: "x".repeat(1e6) })), "new", "a huge line after it");
  assert.equal(await branch(line({ type: "mode" })), UNKNOWN);
  assert.equal(await branch(""), UNKNOWN);
  assert.equal(await branch(line({ cwd: "new" })), UNKNOWN, "not absolute");
  assert.equal(await branch(line({ cwd: `${home}/new\nx` })), UNKNOWN, "a line break");
  rmSync(join(home, ".claude/projects/-p/session.jsonl"));
  assert.equal((await run()).code, UNKNOWN, "/clear is moving the transcript");
});

// Text with many quotes and backslashes, as in a file with code.
const CODE = '  "key": "va\\\\lue",\n\tconst x = {"a": [1]};\n';

test("huge lines don't slow it down", async () => {
  head("repo/.git");
  const cwd = join(home, "repo");
  const cases = {
    "full of code": [line({ message: { content: CODE.repeat(2e6 / CODE.length) }, cwd })],
    // The last 4 MB start inside the first line's text, which then takes the place of structure.
    "cut in the middle": [line({ text: "{ a [b] ".repeat(4e5), cwd: home }), line({ cwd }), line({ text: "x".repeat(2e6) })],
    numbers: [line({ data: Array(5e5).fill(1), cwd })],
    backslashes: [line({ text: "\\".repeat(5e5), cwd })],
  };
  // Most of the time goes into starting the program, which takes several times longer while the computer is busy. So each
  // is timed three times in turns with a small transcript, and the best of each counts.
  const best = { small: Infinity };
  for (let n = 0; n < 3; n++) for (const [name, content] of [["small", [line({ cwd })]], ...Object.entries(cases)]) {
    transcript(...content);
    const started = performance.now();
    assert.equal((await run()).stdout, "main\n", name);
    best[name] = Math.min(best[name] ?? Infinity, performance.now() - started);
  }
  for (const name of Object.keys(cases)) assert.ok(best[name] < Math.max(1500, 2.5 * best.small), `${name}: ${best[name]} ms, and ${best.small} ms for a small one`);
});

test("the folder never appears in the output or in an error", async () => {
  const outputs = [];
  const see = async (cwd) => { transcript(line({ type: "user", cwd })); outputs.push(JSON.stringify(await run())); };
  const base = folder(SECRET);
  await see(base);
  await see(join(base, "gone"));
  await see(`relative/${SECRET}`);
  await see(`${base}\n${SECRET}`);
  write(`${SECRET}/.git`, `gitdir: /nowhere/${SECRET}\n`);
  await see(base);
  write(`${SECRET}/.git`, `${SECRET}\n`);
  await see(base);
  rmSync(join(base, ".git"));
  head(`${SECRET}/.git`, `${SECRET}\n`);
  await see(base);
  for (const path of [`${SECRET}/.git/HEAD`, `${SECRET}/.git`, SECRET]) {
    lock(join(home, path));
    await see(base);
  }
  unlock(base);
  unlock(join(base, ".git"));
  assert.equal(outputs.length, 10);
  for (const output of outputs) assert.ok(!output.includes(SECRET) && !output.includes(home), output);
});

test("a name is safe to draw", () => {
  assert.equal(branchName(`fix/"it's"\\n\n`), `fix/"it's"\\n`);
  assert.equal(branchName("a\u001b[31mb\u0000\tc\u202e\u2028d\u0085"), "a[31mbcd");
  assert.equal([...branchName("😀".repeat(500))].length, 200);
  for (const raw of ["", "\n", "\u0007", null, undefined]) assert.equal(branchName(raw), null);
});

// A lookup per agent, answered by hand.
function fake() {
  const asked = [], clock = { now: 0 };
  const branches = new Branches({ now: () => clock.now, ask: (path, options) => new Promise((resolve, reject) => asked.push({ path, options, resolve, reject })) });
  const tick = () => new Promise((done) => setImmediate(done));
  const answer = async (index, stdout, code = 0) => { asked[index].resolve({ code, stdout, stderr: "" }); await tick(); };
  const follow = (...ids) => branches.follow(ids.map((id) => [id, `./${id}`]));
  return { asked, clock, branches, tick, answer, follow };
}

test("a blocked folder doesn't hold up the others", async () => {
  const { asked, clock, branches, answer, follow } = fake();
  follow("main", "stuck", "b");
  assert.deepEqual(asked.map(({ path, options }) => [path, options.timeout]), [["./main", 2000], ["./stuck", 2000], ["./b", 2000]]);
  await answer(0, "one\n");
  await answer(2, "two\n");
  assert.deepEqual(["main", "stuck", "b"].map((id) => branches.of(id)), ["one", null, "two"]);
  clock.now = 5000;
  follow("main", "stuck", "b"); // Once more for the stuck one.
  await answer(3, "one\n");
  await answer(5, "two\n");
  clock.now = 10000;
  follow("main", "stuck", "b");
  assert.deepEqual(asked.slice(6).map(({ path }) => path), ["./main", "./b"]);
});

const SILENCE = {
  "never answers": async () => {},
  "times out": async ({ asked, tick }) => { asked.at(-1).reject(new Error("timeout")); await tick(); },
  "is killed": ({ asked, answer }) => answer(asked.length - 1, "", null),
};
const refuse = ({ asked, answer }) => answer(asked.length - 1, "", 4);

/** Follows an agent whose lookups all fail, and says when it was asked about, in seconds. */
async function askedAt(all, fail, ms) {
  const { asked, clock, follow } = all, start = clock.now, times = [];
  for (; clock.now < start + ms; clock.now += 1000) {
    const before = asked.length;
    follow("a");
    if (asked.length > before) { times.push((clock.now - start) / 1000); await fail(all); }
  }
  return times;
}

test("a folder that fails is asked again ever less often, and a late yes is picked up", async () => {
  const MINUTES = [0, 60, 180, 420, 720, 1020]; // After 1, 2, 4, 5 and 5 minutes.
  for (const [name, fail] of Object.entries({ ...SILENCE, refuses: refuse })) {
    const all = fake(), { asked, clock, branches, answer, follow } = all;
    const expected = name === "refuses" ? MINUTES : [0, ...MINUTES.map((time) => time + 5)]; // One more chance, soon.
    assert.deepEqual(await askedAt(all, fail, 1200000), expected, name);
    clock.now += 5 * 60000;
    follow("a");
    const late = asked.length - 1;
    await answer(late, "main\n");
    assert.equal(branches.of("a"), "main", name);
    clock.now += 5000;
    assert.deepEqual((await askedAt(all, fail, 70000)).slice(0, 2), name === "refuses" ? [0, 60] : [0, 5], `${name}: the count starts again`);
  }
});

test("silence keeps the branch once, and then clears it", async () => {
  for (const [name, fail] of Object.entries(SILENCE)) {
    const all = fake(), { clock, branches, answer, follow } = all;
    follow("a");
    await answer(0, "main\n");
    clock.now = 5000;
    await askedAt(all, fail, 5000);
    assert.equal(branches.of("a"), "main", name);
    await askedAt(all, fail, 5000);
    assert.equal(branches.of("a"), null, name);
  }
});

test("a refusal clears the branch at once", async () => {
  const all = fake(), { clock, branches, answer, follow } = all;
  follow("a");
  await answer(0, "main\n");
  clock.now = 5000;
  follow("a");
  await refuse(all);
  assert.equal(branches.of("a"), null);
});

test("an answer after the limit is ignored", async () => {
  const { asked, clock, branches, answer, follow } = fake();
  follow("a");
  clock.now = 2001; // For example, the Mac slept.
  await answer(0, "old\n");
  assert.equal(branches.of("a"), null);
  clock.now = 4999;
  follow("a");
  assert.equal(asked.length, 1);
});

test("a transcript that doesn't say the folder yet is asked again soon, and keeps the branch", async () => {
  const { asked, clock, branches, answer, follow } = fake();
  follow("a");
  await answer(0, "", 5);
  clock.now = 5000;
  follow("a");
  assert.equal(asked.length, 2);
  await answer(1, "main\n");
  clock.now = 10000;
  follow("a");
  await answer(2, "", 5); // For example, /clear is moving it.
  assert.equal(branches.of("a"), "main");
  clock.now = 15000;
  follow("a");
  await answer(3, "", 0);
  assert.equal(branches.of("a"), null, "it left the repo");
  clock.now = 20000;
  follow("a");
  assert.equal(asked.length, 5, "no branch isn't a failure");
});

test("after the clock goes back, branches are still looked up", async () => {
  for (const [code, seconds] of [[0, 5], [4, 60]]) {
    const { asked, clock, answer, follow } = fake();
    clock.now = 1e9;
    follow("a");
    await answer(0, "main\n", code);
    clock.now -= 3600e3;
    follow("a");
    assert.equal(asked.length, 2, "at once");
    await answer(1, "main\n", code);
    clock.now += seconds * 1000 - 1;
    follow("a");
    assert.equal(asked.length, 2);
    clock.now += code ? 60e3 + 1 : 1; // A second refusal waits twice as long.
    follow("a");
    assert.equal(asked.length, 3);
  }
});

test("many agents take turns", async () => {
  const { asked, clock, answer, follow } = fake(), ids = Array.from({ length: 30 }, (_, i) => `a${i}`);
  for (; clock.now < 20000; clock.now += 2000) {
    const before = asked.length;
    follow(...ids);
    assert.ok(asked.length - before <= 8);
    for (let i = before; i < asked.length; i++) await answer(i, "main\n");
  }
  assert.equal(new Set(asked.map(({ path }) => path)).size, 30);
});

test("an agent that ended keeps its branch, though a lookup was under way", async () => {
  const { asked, clock, branches, answer, follow } = fake();
  follow("a", "b");
  await answer(0, "seen\n");
  clock.now = 5000;
  follow("a", "b");
  follow();
  for (const [i] of asked.entries()) await answer(i, "other\n");
  assert.deepEqual([branches.of("a"), branches.of("b")], ["seen", null]);
});

// The same, through the collector: what the files say decides who is followed.
const S1 = "11111111-1111-4111-8111-111111111111", S2 = "22222222-2222-4222-8222-222222222222";
const START = Date.parse("2026-01-01T10:00:00.000Z");

function session() {
  const state = { now: START + 60000, id: S1, startedAt: START, branch: "one", agents: {}, claude: true, broken: false, asked: [] };
  const list = () => {
    if (!state.claude) return "";
    const base = `./-p/${state.id}`, where = (id) => `./-p/${state.agents[id].in ?? state.id}/subagents/agent-${id}`;
    const rows = [`S\t${state.id}\t${state.startedAt}\tcli\tbusy`, `F 1:${state.now}:1 ${base}.jsonl`];
    for (const [id, agent] of Object.entries(state.agents)) {
      rows.push(`A\t${base}/subagents/agent-${id}.meta.json\tExplore\tTask\t\t\t${agent.finished ?? ""}\t\t${agent.worktree ?? ""}\t${agent.removed ?? ""}`,
        `F 1:${START / 1000}:2 ${base}/subagents/agent-${id}.meta.json`, `F 1:${START / 1000}:3 ${where(id)}.jsonl`);
    }
    return rows.join("\n");
  };
  const exec = async (_command, [, script, , , ...args]) => {
    if (script === LIST) return { code: 0, stdout: list() };
    if (script !== BRANCH) return { code: 0, stdout: args.map((path) => `T\t${path}\t2026-01-01T10:00:01Z\t${new Date(state.last ?? state.now).toISOString()}\t0\t\t\tclaude-a\thigh\t5\t0`).join("\n") };
    state.asked.push(args[0]);
    if (state.broken) return new Promise(() => {});
    return { code: 0, stdout: `${state.branch}\n` };
  };
  const open = () => {
    const now = () => state.now, c = new Collector({ reader: new MacReader({ exec, home: "/h", now }), now });
    return async (ms = 6000) => {
      state.now += ms;
      await c.collect("t1");
      await new Promise((done) => setImmediate(done));
      const result = await c.collect("t1"); // Found by the lookups of the one before.
      return { ...Object.fromEntries((result.agents ?? []).map(({ id, branch }) => [id, branch])), main: result.main?.branch, result };
    };
  };
  return { state, open };
}

test("an agent that ends while its tab is hidden keeps the last branch seen, or has none", async () => {
  const { state, open } = session(), collect = open();
  state.agents = { a1: {} };
  assert.deepEqual([(await collect()).a1], ["one"]);
  Object.assign(state, { branch: "two", agents: { a1: { finished: true }, b2: { finished: true } } });
  const { a1, b2, main } = await collect(60000);
  assert.deepEqual([a1, b2, main], ["one", null, "two"]);
  state.agents.a1 = {}; // Resumed.
  assert.equal((await collect()).a1, "two");
});

test("a quiet agent is followed too, and the main session though nothing changes", async () => {
  const { state, open } = session(), collect = open();
  state.last = state.now;
  state.agents = { a1: {} };
  await collect();
  state.branch = "two";
  const { a1, main, result } = await collect(6 * 60000);
  assert.deepEqual([a1, main], ["two", "two"]);
  assert.ok(state.now - result.agents[0].last > 5 * 60000);
});

test("after /clear an agent keeps its branch, and the main session starts again", async () => {
  const { state, open } = session(), collect = open();
  state.agents = { a1: {}, b2: {} };
  await collect();
  Object.assign(state, { id: S2, branch: "two", broken: true, agents: { a1: { in: S1 }, b2: { finished: true } } });
  const { a1, b2, main } = await collect(1000);
  assert.deepEqual([a1, b2, main], ["one", "one", null]);
  state.broken = false;
  const later = await collect(120000);
  assert.deepEqual([later.a1, later.b2, later.main], ["two", "one", "two"]);
  assert.ok(state.asked.includes(`./-p/${S1}/subagents/agent-a1.jsonl`), "its transcript is still in the old folder");
});

test("Claude closed with an agent running: its branch stays as it was", async () => {
  const { state, open } = session(), collect = open();
  state.agents = { a1: {} };
  state.last = state.now + 6000;
  await collect();
  state.claude = false;
  assert.equal((await collect()).result.state, "none");
  Object.assign(state, { claude: true, startedAt: state.now, branch: "two" });
  const { a1, main } = await collect();
  assert.deepEqual([a1, main], ["one", "two"]);
});

test("reopening the panel forgets the branches of finished agents", async () => {
  const { state, open } = session();
  state.agents = { a1: {}, b2: {} };
  await open()();
  state.agents.a1 = { finished: true };
  const { a1, b2, main } = await open()();
  assert.deepEqual([a1, b2, main], [null, "one", "one"]);
});

test("a worktree that is removed when its agent ends: the branch stays, and is forgotten on reopening", async () => {
  const { state, open } = session(), collect = open();
  const shown = ({ result }) => buildTree(result, state.now).children.map(({ branch, worktree }) => [branch, worktree]);
  state.agents = { a1: { worktree: "worktree-a1" } };
  assert.deepEqual(shown(await collect()), [["one", true]]);
  // The folder goes first, so a lookup may find no branch before the agent has ended.
  state.branch = "";
  assert.deepEqual(shown(await collect()), [["worktree-a1", true]]);
  state.agents.a1 = { finished: true, removed: true };
  state.branch = "parent";
  assert.deepEqual(shown(await collect()), [["worktree-a1", true]]);
  assert.deepEqual(shown(await open()()), [[null, true]], "never the main session's");

  Object.assign(state, { branch: "fix", agents: { b2: { worktree: "worktree-b2" } } });
  await collect();
  state.agents.b2 = { finished: true, removed: true };
  assert.deepEqual(shown(await collect()), [["fix", true]], "the last one seen");
});

test("a lookup that hangs or fails doesn't affect the rest", async () => {
  const { state, open } = session(), collect = open();
  state.agents = { a1: { worktree: "agent-a1" } };
  state.broken = true;
  const { result } = await collect();
  assert.equal(result.state, "ok");
  assert.deepEqual([result.agents[0].reply, result.agents[0].worktree, result.agents[0].branch], [{ model: "claude-a", effort: "high", context: 5 }, "agent-a1", null]);
});
