// The lines every reader prints, as docs/reader.md describes them: the same made-up session, and what is said about it.
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { NEW, OLD, PROJECT, START, asked, at, compacted, home, lines, main, meta, register, said, tool, transcript, usage, write } from "./made-up.js";
import { CANT_LOCK, claude, linesOf, lock, print, startClaudes } from "./system.js";

startClaudes();
const SESSION = `./${PROJECT}/${NEW}`, AGENTS = `${SESSION}/subagents/agent-`;
const row = (...fields) => fields.join("\t");
// What identifies a file differs by system, so it isn't compared.
const listed = (path) => {
  const { size, mtimeMs } = statSync(join(home, ".claude/projects", path));
  return `F ${size}:${Math.floor(mtimeMs / 1000)}:ID ${path}`;
};

async function check(expected) {
  const text = await linesOf("t1c", NEW);
  assert.doesNotMatch(text, /\r|﻿/);
  assert.ok(text.endsWith("\n"));
  const printed = text.split("\n").slice(0, -1).map((line) => line.replace(/^(F \d+:\d+:)\d+ /, "$1ID "));
  assert.deepEqual([...printed].sort(), [...expected].sort());
  // Each file's tokens come after what else is said about it.
  for (const [i, line] of printed.entries()) if (line.startsWith("U\t")) assert.ok(printed.slice(0, i).some((before) => before.startsWith(row("T", line.split("\t")[1], ""))));
}

test("a session, with every field", async () => {
  register(claude, { formerNames: [{ sessionId: OLD }] });
  write(`sessions/${print.pid}.json`, '{"sessionId":');
  main(lines(asked(1, "Go"), { ...said("msg_1", 2, usage(10, 1, 2, 3), tool("Agent", {})), effort: "high" }, said("msg_2", 3, usage(4), undefined, "claude-b"), compacted(4)));
  meta("a1", { description: 'Say "hi" \\ ñ\n', model: "opus", finished: true, worktreeBranch: "fix/a" });
  transcript("a1", lines(asked(5, "Go"), said("msg_3", 6, usage(5), tool("Read", { file_path: '/x/a "b".md' }))) + '{"type":"assis');
  meta("b2", { parentAgentId: "a1", stoppedByUser: true, finished: false, worktreeCleanlyRemoved: true });
  transcript("b2", lines(asked(7, "Go")), OLD); // Where /clear left it.
  write(`projects/${PROJECT}/${NEW}/subagents/agent-c3.meta.json`, '{"agentType":');
  const moved = `./${PROJECT}/${OLD}/subagents/agent-b2.jsonl`;
  await check([
    row("S", NEW, START, "cli", "busy"),
    "S",
    row("A", `${AGENTS}a1.meta.json`, "Explore", "Say \u0001hi\u0001 \u0002 ñ\\n", "opus", "", "true", "", "fix/a", ""),
    row("A", `${AGENTS}b2.meta.json`, "Explore", "Task b2", "", "a1", "false", "true", "", "true"),
    ...[`${SESSION}.jsonl`, `${AGENTS}a1.meta.json`, `${AGENTS}a1.jsonl`, `${AGENTS}b2.meta.json`, `${AGENTS}c3.meta.json`, moved].map(listed),
    row("T", `${SESSION}.jsonl`, at(1), at(4), 0, "", "", "claude-b", "", "", 1),
    row("U", `${SESSION}.jsonl`, "claude-a", 10, 1, 2, 3),
    row("U", `${SESSION}.jsonl`, "claude-b", 4, 0, 0, 0),
    row("T", `${AGENTS}a1.jsonl`, at(5), at(6), 0, "Read", "a \u0001b\u0001.md", "claude-a", "", 5, 0),
    row("U", `${AGENTS}a1.jsonl`, "claude-a", 5, 0, 0, 0),
    row("T", moved, at(7), at(7), 0, "", "", "", "", "", 0),
  ]);
});

test("a format that changed, and a transcript that can't be read", { skip: CANT_LOCK }, async () => {
  register(claude);
  main(lines({ ...asked(1, "Go"), type: undefined }));
  meta("a1");
  lock(transcript("a1", lines(asked(2, "Go"))));
  await check([
    row("S", NEW, START, "cli", "busy"),
    row("A", `${AGENTS}a1.meta.json`, "Explore", "Task a1", "", "", "", "", "", ""),
    ...[`${SESSION}.jsonl`, `${AGENTS}a1.meta.json`, `${AGENTS}a1.jsonl`].map(listed),
    row("T", `${SESSION}.jsonl`, at(1), at(1), 1, "", "", "", "", "", 0),
    row("E", `${AGENTS}a1.jsonl`),
  ]);
});
