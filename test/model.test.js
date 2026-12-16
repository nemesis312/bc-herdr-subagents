import assert from "node:assert/strict";
import test from "node:test";
import { buildTree, foldTree, statusOf, usageByModel } from "../mods/subagents/model.js";

const MINUTE = 60000, START = 1000 * MINUTE, NOW = START + 60 * MINUTE;
const tokens = (output, input = 0, cacheRead = 0, cacheWrite = 0) => ({ output, input, cacheRead, cacheWrite });
// `first` and `last` are minutes after the session started.
const agent = (id, { first = 0, last = 59, ...fields } = {}) => ({ id, type: "Explore", task: `Task ${id}`, parent: null, model: null, finished: false, stopped: false, models: {}, tool: null,
  ...fields, first: START + first * MINUTE, last: START + last * MINUTE });
const done = (id, last, fields) => agent(id, { last, finished: true, ...fields });
const at = (minute) => START + minute * MINUTE;
const data = (...agents) => ({ state: "ok", session: { id: "s", startedAt: START, status: "busy" }, main: { first: START, last: NOW, models: {}, tool: null }, agents });
const shape = (node) => (node.children.length ? { [node.id]: node.children.map(shape) } : node.folded ? `${node.id}=${node.folded}` : node.id);

test("statusOf", () => {
  const cases = [
    ["working", agent("a")],
    ["working", agent("a", { last: 55.01 })],
    ["quiet", agent("a", { last: 55 })],
    ["done", done("a", 1)],
    ["done", done("a", -5)],
    ["stopped", agent("a", { stopped: true })],
    ["stopped", done("a", 59, { stopped: true })],
    ["stopped", agent("a", { last: -1 })],
    ["quiet", agent("a", { last: 0 })],
  ];
  for (const [status, value] of cases) assert.equal(statusOf(value, START, NOW), status);
});

test("a resumed agent goes back to working", () => {
  const status = (value) => buildTree(data(value), NOW).children[0].status;
  assert.deepEqual([done("a", 59), agent("a"), done("a", 59)].map(status), ["done", "working", "done"]);
});

test("times", () => {
  const ms = (value) => buildTree(data(value), NOW).children[0].ms / MINUTE;
  assert.equal(ms(agent("a", { first: 10 })), 50, "working: since it started");
  assert.equal(ms(agent("a", { first: 10, last: 40 })), 20, "quiet: since it went quiet");
  assert.equal(ms(done("a", 40, { first: 10 })), 30, "done: what it took");
});

test("agents hang from their caller, oldest first", () => {
  const root = buildTree(data(agent("c", { first: 3, parent: "a" }), agent("b", { first: 2 }), agent("a", { first: 1 }), agent("d", { first: 2, parent: "a" })), NOW);
  assert.deepEqual(shape(root), { main: [{ a: ["d", "c"] }, "b"] });
  assert.equal(root.status, "working");
  assert.equal(buildTree({ ...data(), session: { id: "s", startedAt: START, status: "idle" } }, NOW).status, "idle");
});

test("an agent whose caller is missing hangs from the main session", () => {
  const root = buildTree(data(agent("a", { parent: "gone" }), agent("b", { parent: "a" })), NOW);
  assert.deepEqual(shape(root), { main: [{ a: ["b"] }] });
  assert.equal(root.children[0].caller, "main");
});

test("callers in a circle still show every agent once", () => {
  assert.deepEqual(shape(buildTree(data(agent("a", { parent: "a" })), NOW)), { main: ["a"] });
  const root = buildTree(data(agent("a", { parent: "c" }), agent("b", { parent: "a" }), agent("c", { parent: "b" }), agent("d", { parent: "c" })), NOW);
  assert.deepEqual(shape(root), { main: [{ a: [{ b: [{ c: ["d"] }] }] }] });
});

test("each node describes its last reply and its branch", () => {
  const about = ({ model, effort, context, replied, compacted, branch, worktree }) => [model, effort, context, replied, compacted, branch, worktree];
  const of = (fields) => about(buildTree(data(agent("a", fields)), NOW).children[0]);
  const reply = { model: "y", effort: "high", context: 129000 };
  assert.deepEqual(of({ model: "opus", models: { x: tokens(9), y: tokens(5) }, reply, branch: "main" }), ["y", "high", 129000, true, false, "main", false]);
  assert.deepEqual(of({ reply: { ...reply, effort: null, context: null }, compacted: true }), ["y", null, null, true, true, null, false]);
  assert.deepEqual(of({ model: "opus" }), ["opus", null, null, false, false, null, false], "the model asked for, until it replies");
  assert.deepEqual(of({}), [null, null, null, false, false, null, false]);
  assert.deepEqual(of({ worktree: "agent-1", branch: "fix" }).slice(-2), ["fix", true]);
  assert.deepEqual(of({ worktree: "agent-1", branch: null }).slice(-2), ["agent-1", true]);
  assert.deepEqual(of({ worktree: true, branch: "fix" }).slice(-2), ["fix", true]);
  assert.deepEqual(of({ worktree: true, branch: null }).slice(-2), [null, true], "its name isn't known any more");

  const value = data();
  Object.assign(value.main, { reply, branch: "main" });
  assert.deepEqual(about(buildTree(value, NOW)), ["y", "high", 129000, true, false, "main", false]);
});

test("each caller keeps its running agents and the 3 that finished last", () => {
  const agents = [done("a", 1), done("b", 9), done("c", 3), agent("w"), agent("q", { last: 10 }), done("d", 7), agent("s", { last: 2, stopped: true }), done("e", 5)];
  const root = buildTree(data(...agents), NOW);
  const folded = foldTree(root, at(9.5));
  assert.deepEqual(shape(folded), { main: ["b", "d", "e", "q", "w", "done:main=3"] });
  assert.equal(folded.children.at(-1).caller, "main");
  assert.equal(foldTree(root, NOW, new Set(["main"])).children.length, agents.length);
  assert.equal(root.children.length, agents.length, "the tree itself doesn't change");
});

test("a single older finished agent doesn't fold, but two do", () => {
  const fold = (...agents) => shape(foldTree(buildTree(data(...agents), NOW), at(14)));
  const recent = [done("x", 11), done("y", 12), done("z", 13)];
  assert.deepEqual(fold(done("a", 9), ...recent).main.toSorted(), ["a", "x", "y", "z"]);
  assert.deepEqual(fold(done("a", 9), done("b", 8), ...recent).main.at(-1), "done:main=2");
  assert.deepEqual(fold(done("a", 9), done("b", 8, { parent: "a" }), ...recent).main.at(-1), "done:main=2", "one with an agent below it makes two");
});

test("3 agents that just finished don't fold", () => {
  assert.deepEqual(shape(foldTree(buildTree(data(done("a", 1), done("b", 2), done("c", 3)), NOW), at(4))), { main: ["a", "b", "c"] });
});

test("finished agents fold 5 minutes after they end, though nothing new finishes", () => {
  const root = buildTree(data(done("a", 1), done("b", 2), done("c", 3), agent("w")), NOW);
  const fold = (minute) => shape(foldTree(root, at(minute))).main.toSorted();
  assert.deepEqual(fold(6.99), ["a", "b", "c", "w"], "a is over 5 minutes old, but a box for one saves nothing");
  assert.deepEqual(fold(7), ["c", "done:main=2", "w"]);
  assert.deepEqual(fold(8), ["done:main=3", "w"]);
});

test("a finished agent stays while something below it runs", () => {
  const recent = [done("x", 56), done("y", 57), done("z", 58)];
  const chain = (leaf) => [done("a", 1), done("b", 2, { parent: "a" }), leaf];
  const fold = (...agents) => shape(foldTree(buildTree(data(...agents), NOW), NOW));
  assert.deepEqual(fold(...recent, ...chain(agent("c", { parent: "b" }))), { main: [{ a: [{ b: ["c"] }] }, "x", "y", "z"] });
  assert.deepEqual(fold(...recent, ...chain(done("c", 3, { parent: "b" }))), { main: ["x", "y", "z", "done:main=3"] }, "the box counts everything below it");
});

test("usage adds up per model and per agent", () => {
  const value = data(agent("a", { models: { x: tokens(10, 1, 2, 3), y: tokens(1) } }), agent("b", { models: { x: tokens(20, 1, 1, 1) } }), agent("c"));
  value.main.models = { y: tokens(5, 4, 3, 2) };
  const usage = usageByModel(value);
  assert.deepEqual(usage.map(({ agents, ...total }) => [total, agents.map(({ id, output }) => [id, output])]), [
    [{ model: "x", ...tokens(30, 2, 3, 4) }, [["b", 20], ["a", 10]]],
    [{ model: "y", ...tokens(6, 4, 3, 2) }, [["main", 5], ["a", 1]]],
  ]);
  assert.deepEqual(usageByModel(data()), []);
});
