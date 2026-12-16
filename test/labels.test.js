import assert from "node:assert/strict";
import test from "node:test";
import { agentName, clock, contextText, duration, initials, modelLabel, replyFacts, replyText, statusText, tokens, toolText } from "../mods/subagents/labels.js";

test("the time of a message: alone today, with its date on other days, and nothing if it isn't known", () => {
  const at = (...time) => new Date(2026, ...time).getTime(), now = at(0, 10, 14, 30);
  assert.deepEqual([at(0, 10, 0, 0), at(0, 10, 14, 5), at(0, 9, 23, 59), at(0, 5, 9, 7), new Date(2025, 11, 15, 12).getTime(), null].map((time) => clock(time, now)),
    ["00:00", "14:05", "Jan 9, 23:59", "Jan 5, 09:07", "Dec 15, 12:00", ""]);
});

test("agent types get a short name and two initials", () => {
  const label = (type) => [agentName(type), initials(agentName(type))];
  assert.deepEqual(label("main"), ["Claude", "CL"]);
  assert.deepEqual(label("bc-agent-go-dev:go"), ["Go", "GO"]);
  assert.deepEqual(label("general-purpose"), ["General purpose", "GP"]);
  assert.deepEqual(label("Explore"), ["Explore", "EX"]);
  assert.deepEqual(label("bc-agent-qa:qa"), ["QA", "QA"]);
  assert.deepEqual(label("bc-agent-nextjs-dev:nextjs"), ["Next.js", "NE"]);
  assert.deepEqual(label("bc-agent-dotnet-dev:dotnet"), [".NET", "NE"]);
  assert.deepEqual(label("bc-agent-tech-writer:writer-blog"), ["Writer blog", "WB"]);
  assert.deepEqual(label("claude"), ["Claude agent", "CA"]);
  assert.deepEqual(label("x"), ["X", "X"]);
});

test("odd agent types still get something to show", () => {
  assert.equal(agentName("plugin:"), "plugin:");
  // Names that every JavaScript object has.
  assert.deepEqual(["constructor", "__proto__", "x:toString", "hasOwnProperty"].map(agentName), ["Constructor", "Proto", "ToString", "HasOwnProperty"]);
  assert.deepEqual(modelLabel("constructor"), { name: "constructor", family: null });
  assert.deepEqual(modelLabel("claude-constructor-1"), { name: "Constructor 1", family: "constructor" });
  assert.equal(initials("--"), "?");
  assert.equal(initials("ñandú"), "ÑA");
  assert.equal(agentName("<b>x</b>"), "<b>x</b>");
});

test("models get friendly names, and unknown ones keep theirs", () => {
  const name = (id) => modelLabel(id).name;
  assert.deepEqual(modelLabel("claude-opus-5-5"), { name: "Opus 5.5", family: "opus" });
  assert.equal(name("claude-haiku-4-5-20251001"), "Haiku 4.5");
  assert.equal(name("claude-sonnet-4-20250514"), "Sonnet 4");
  assert.deepEqual(modelLabel("claude-3-5-sonnet-20241022"), { name: "Sonnet 3.5", family: "sonnet" });
  assert.deepEqual(modelLabel("opus"), { name: "Opus", family: "opus" });
  assert.deepEqual(modelLabel("gpt-oss:120b"), { name: "gpt-oss:120b", family: null });
  assert.deepEqual(modelLabel("claude-opus-5-5[1m]"), { name: "claude-opus-5-5[1m]", family: null });
});

test("times", () => {
  assert.deepEqual([0, 42e3, 60e3, 630e3, 3600e3, 7500e3].map((ms) => duration(ms)), ["0s", "42s", "1m", "10m", "1h", "2h 5m"]);
  assert.deepEqual([42e3, 60e3, 630e3, 7500e3].map((ms) => duration(ms, true)), ["42s", "1m", "10m 30s", "2h 5m"]);
});

test("token counts", () => {
  assert.deepEqual([0, 999, 1000, 11234, 99949, 99950, 340400, 999499, 999500, 2140000, 123456789].map(tokens),
    ["0", "999", "1.0k", "11.2k", "99.9k", "100k", "340k", "999k", "1.0M", "2.1M", "123M"]);
});

test("context sizes", () => {
  assert.deepEqual([1, 950, 999, 1000, 38123, 129499, 129500, 999499, 999500, 1240000, 12000000].map(contextText),
    ["CTX 1", "CTX 950", "CTX 999", "CTX 1k", "CTX 38k", "CTX 129k", "CTX 130k", "CTX 999k", "CTX 1.0M", "CTX 1.2M", "CTX 12.0M"]);
  assert.deepEqual([null, undefined, 0].map(contextText), ["", "", ""], "a reply without usage isn't an empty context");
});

const replied = { status: "working", model: "claude-sonnet-5-5", effort: "high", context: 129000, replied: true, compacted: false, branch: "main", worktree: false };

test("the line about the last reply leaves out what isn't known", () => {
  const line = (fields) => { const { start, end } = replyText({ ...replied, ...fields }); return [start, end]; };
  assert.deepEqual(line({}), ["Sonnet 5.5 · high", " · CTX 129k"]);
  assert.deepEqual(line({ effort: null }), ["Sonnet 5.5", " · CTX 129k"]);
  assert.deepEqual(line({ context: null, compacted: true }), ["Sonnet 5.5 · high", ""]);
  assert.deepEqual(line({ effort: null, context: null }), ["Sonnet 5.5", ""]);
  assert.deepEqual(line({ model: null, effort: null }), ["", "CTX 129k"]);
  assert.deepEqual(line({ model: null, effort: null, context: null }), ["", ""]);
});

test("before the first reply", () => {
  const line = (fields) => replyText({ ...replied, effort: null, context: null, replied: false, ...fields });
  assert.deepEqual(line({}), { start: "Sonnet 5.5 · waiting for first reply", end: "" });
  assert.deepEqual(line({ model: "opus" }), { start: "Opus · waiting for first reply", end: "" });
  assert.deepEqual(line({ model: null }), { start: "Waiting for first reply", end: "" });
  for (const status of ["idle", "quiet"]) assert.equal(line({ model: null, status }).start, "Waiting for first reply");
  for (const status of ["done", "stopped"]) assert.equal(line({ status }).start, "Sonnet 5.5", `${status}: it isn't waiting`);
  assert.equal(line({ compacted: true }).start, "Sonnet 5.5");
});

test("details about the last reply", () => {
  const facts = (fields) => replyFacts({ ...replied, ...fields }), main = { name: "main", worktree: false };
  assert.deepEqual(facts({}), ["Effort high", main, "CTX 129k"]);
  assert.deepEqual(facts({ worktree: true }), ["Effort high", { name: "main", worktree: true }, "CTX 129k"]);
  assert.deepEqual(facts({ branch: null, worktree: true }), ["Effort high", { name: null, worktree: true }, "CTX 129k"]);
  assert.deepEqual(facts({ effort: null }), [main, "CTX 129k"]);
  assert.deepEqual(facts({ effort: null, branch: null, context: null }), []);
  const before = { effort: null, context: null, replied: false };
  assert.deepEqual(facts(before), ["Effort after the first reply", main]);
  assert.deepEqual(facts({ ...before, status: "stopped", branch: null }), []);
});

test("status lines", () => {
  const tool = { name: "Edit", file: "main.go" };
  assert.equal(statusText({ id: "a", status: "working", ms: 125e3, tool }), "Working 2m · Edit main.go");
  assert.equal(statusText({ id: "a", status: "quiet", ms: 420e3, tool: null }), "Quiet 7m");
  assert.equal(statusText({ id: "a", status: "done", ms: 56e3, tool }), "Done in 56s");
  assert.equal(statusText({ id: "a", status: "stopped", ms: 90e3, tool }), "Stopped after 1m 30s");
  assert.equal(statusText({ id: "main", status: "idle", ms: 9e9, tool }), "Idle");
  assert.equal(statusText({ id: "main", status: "working", ms: 9e9, tool: null }), "Working");
});

test("tools", () => {
  assert.equal(toolText({ name: "mcp__bc-board__get_story", file: null }), "bc-board: get_story");
  assert.equal(toolText({ name: "Bash", file: null }), "Bash");
});
