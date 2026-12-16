// Made-up sessions, written as Claude Code writes them in a temporary home. Nothing here knows how they are read, so
// the same sessions and results can test every reader. What depends on the system is in system.js.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach } from "node:test";

export const NEW = "11111111-1111-4111-8111-111111111111", OLD = "22222222-2222-4222-8222-222222222222", SIDE = "33333333-3333-4333-8333-333333333333";
export const PROJECT = "-Users-me-my-app";
export const SECRET = "s3cret-value";
// Far ahead, as a reader may check that Claude's stand-ins, which start now, didn't start after their session did.
export const START = Date.parse("2099-01-01T10:00:00.000Z");
export const at = (seconds) => new Date(START + seconds * 1000).toISOString();

export let home;
// What the system's exec() did in this test: all output, "list", "messages" or the paths read for each run, and the branch
// lookups, as nothing in the mod waits for those.
export const outputs = [], calls = [], lookups = [];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "subagents-"));
  for (const list of [outputs, calls, lookups]) list.length = 0;
});
afterEach(async () => {
  await Promise.all(lookups);
  rmSync(home, { recursive: true, force: true });
});

export function write(path, content) {
  const file = join(home, ".claude", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}
export const register = (child, fields) => write(`sessions/${child.pid}.json`, JSON.stringify({ pid: child.pid, sessionId: NEW, startedAt: START, kind: "interactive", entrypoint: "cli", status: "busy", ...fields }));
export const folder = (session, project = PROJECT) => `projects/${project}/${session}`;
export const meta = (id, fields, session = NEW) => write(`${folder(session)}/subagents/agent-${id}.meta.json`, JSON.stringify({ agentType: "Explore", description: `Task ${id}`, toolUseId: "toolu_1", spawnDepth: 1, ...fields }));
export const lines = (...entries) => entries.map((entry) => JSON.stringify(entry) + "\n").join("");
export const transcript = (id, content, session = NEW) => write(`${folder(session)}/subagents/agent-${id}.jsonl`, content);
export const main = (content, session = NEW) => write(`${folder(session)}.jsonl`, content);

export const usage = (output, input = 0, cacheRead = 0, cacheWrite = 0) => ({ input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead, output_tokens: output });
// The order of the fields is the one Claude Code writes, including the copy of the usage inside `iterations`.
export const said = (id, seconds, use, content = [{ type: "text", text: "Hello" }], model = "claude-a") => ({
  parentUuid: null, isSidechain: true,
  message: { model, id, type: "message", role: "assistant", content, stop_reason: null, usage: use && { ...use, iterations: [{ ...use, type: "message" }] } },
  type: "assistant", uuid: "u", timestamp: at(seconds),
});
export const asked = (seconds, content, extra) => ({ parentUuid: null, isSidechain: true, type: "user", message: { role: "user", content }, uuid: "u", timestamp: at(seconds), ...extra });
export const tool = (name, input) => [{ type: "tool_use", id: "toolu_1", name, input, caller: { type: "direct" } }];
export const compacted = (seconds) => ({ type: "system", subtype: "compact_boundary", content: "Conversation compacted", timestamp: at(seconds), compactMetadata: { trigger: "manual", preTokens: 999 } });

// What the collector makes of them.
export const tokens = (output, input = 0, cacheRead = 0, cacheWrite = 0) => ({ output, input, cacheRead, cacheWrite });
export const reply = (context, model = "claude-a", effort = null) => ({ model, effort, context });
export const silent = { reply: null, compacted: false, branch: null };

/** Checks that a collector repeats its last good result twice when `fail()` breaks something, and no more than that. */
export async function keepsTheLastGood(c, fail, repair, name) {
  repair();
  const good = await c.collect("t1c");
  assert.equal(good.state, "empty", name);
  fail();
  assert.equal(await c.collect("t1c"), good, name);
  assert.equal(await c.collect("t1c"), good, name);
  repair();
  assert.equal((await c.collect("t1c")).state, "empty", `${name}: a good run starts the count again`);
  fail();
  assert.equal((await c.collect("t1c")).state, "empty", name);
  assert.equal((await c.collect("t1c")).state, "empty", name);
  assert.deepEqual(await c.collect("t1c"), { state: "unreadable" }, name);
  assert.deepEqual(await c.collect("t1c"), { state: "unreadable" }, name);
}
