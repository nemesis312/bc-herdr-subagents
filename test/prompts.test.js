// What you typed: the real reader of this system against made-up transcripts, and when it's read. Every reader must give the
// same messages. What only one of them can be asked is in reader-mac.test.js and reader-windows.test.js.
import assert from "node:assert/strict";
import { appendFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Collector } from "../mods/subagents/collect.js";
import { clean, cut, history, parsePrompts, preview, Prompts, visible } from "../mods/subagents/prompts.js";
import { NEW, PROJECT, SECRET, SIDE, START, calls, folder, home, lines, main, meta, outputs, register, transcript as agent, write } from "./made-up.js";
import { CANT_LOCK, Reader, claude, exec, lock, startClaudes } from "./system.js";
import { areSoon } from "./timing.js";

startClaudes();
const PATH = "./-p/session.jsonl";
const at = (seconds) => new Date(START + seconds * 1000).toISOString();
const QUEUED = "aaaaaaaa-1111-4111-8111-111111111111";
let uuid = 0;

// The order of the fields is the one Claude Code writes.
const user = (seconds, content, extra) => ({ parentUuid: null, isSidechain: false, promptId: "p", type: "user", message: { role: "user", content }, uuid: `u${++uuid}`, timestamp: at(seconds), ...extra });
const typed = (seconds, content, extra) => user(seconds, content, { origin: { kind: "human" }, promptSource: "typed", cwd: "/x", ...extra });
const queued = (seconds, prompt, extra, kind = "human") => ({ parentUuid: null, isSidechain: false, attachment: { type: "queued_command", prompt, source_uuid: QUEUED, commandMode: "prompt", origin: { kind }, timestamp: at(seconds), ...extra }, type: "attachment", uuid: `u${++uuid}`, timestamp: at(seconds) });
const command = (name, args = "") => `<command-name>${name}</command-name>\n            <command-message>${name.slice(1)}</command-message>\n            <command-args>${args}</command-args>`;
const system = (seconds, content) => ({ parentUuid: null, isSidechain: false, type: "system", subtype: "local_command", content, level: "info", timestamp: at(seconds), uuid: `u${++uuid}`, isMeta: false });
const said = (seconds, content = [{ type: "text", text: "Hello" }]) => ({ type: "assistant", message: { role: "assistant", content }, uuid: `u${++uuid}`, timestamp: at(seconds) });
const block = (text) => ({ type: "text", text });
const image = (data = "aGk=") => ({ type: "image", source: { type: "base64", media_type: "image/png", data } });
const result = (content, extra) => user(50, [{ type: "tool_result", tool_use_id: "toolu_1", content }], extra);

const transcript = (stamp = "1:1:1", { session = "a", size = 1, inode = "1", path = PATH } = {}) => ({ session, file: { path, stamp, size, inode } });
/** A collector with the section on, and a refresh of it. */
function reading({ on = true, now, exec: run = exec } = {}) {
  register(claude);
  const c = new Collector({ reader: new Reader({ exec: run, home, now }), now });
  c.showMessages(on);
  return c;
}
async function refresh(c) {
  await c.collect("t1c");
  return c.readMessages();
}
/** What the reader says for a transcript. */
async function promptsOf(content, options) {
  main(content);
  const c = reading(options);
  await refresh(c);
  return c.prompts;
}
/** The same, oldest first. */
async function read(...entries) {
  const { state, messages } = await promptsOf(entries.every((entry) => typeof entry === "string") ? entries.join("") : lines(...entries));
  assert.equal(state, messages.length ? "ok" : "empty");
  return messages.reverse();
}
const texts = async (...entries) => (await read(...entries)).map((message) => message.text);
const stateOf = async (content) => (await promptsOf(content)).state;
const printed = () => outputs.join("").split("\n").filter((line) => line.startsWith("P\t"));

test("messages, queued messages, slash commands and shell commands, in order", async () => {
  const messages = await read(
    { type: "mode", mode: "normal" },
    typed(1, "First"), said(2), queued(3, "While you work"), queued(4, [block("With a list")], { source_uuid: "other" }),
    user(5, command("/model", "opus  4\nnow")), user(6, command("/help")), system(7, command("/reload-plugins")),
    user(8, "<command-message>review:pr</command-message>\n<command-name>/review:pr</command-name>\n<command-args>12 </command-args></command-args>"),
    user(9, "<command-message>init</command-message>\n<command-name>/init</command-name>"),
    user(10, "<bash-input> ls | grep 'a' > \"b\"</bash-input>"), typed(11, [block("Last")]),
  );
  assert.deepEqual(messages.map(({ at, kind, text }) => [(at - START) / 1000, kind, text]), [
    [1, "message", "First"], [3, "message", "While you work"], [4, "message", "With a list"],
    [5, "command", "/model opus  4\nnow"], [6, "command", "/help"], [7, "command", "/reload-plugins"], [8, "command", "/review:pr 12 </command-args>"], [9, "command", "/init"],
    [10, "shell", "! ls | grep 'a' > \"b\""], [11, "message", "Last"],
  ]);
});

test("a queued message stored twice shows once, and a repeated text shows both", async () => {
  assert.deepEqual(await texts(queued(1, "Go"), typed(2, "Go", { uuid: QUEUED })), ["Go"]);
  assert.deepEqual(await texts(typed(1, "Go", { uuid: QUEUED }), queued(2, "Go")), ["Go"]);
  assert.deepEqual(await texts(typed(1, "Go"), queued(2, "Go"), typed(3, "Go"), queued(4, "Go", { source_uuid: undefined })), ["Go", "Go", "Go", "Go"]);
});

test("what you didn't type is left out", async () => {
  const others = [
    user(1, "Report", { origin: { kind: "peer" }, isMeta: true }), user(1, "<task-notification>x</task-notification>", { origin: { kind: "task-notification" } }),
    user(1, command("/model"), { origin: { kind: "task-notification" } }),
    queued(1, "<agent-message>x</agent-message>", { isMeta: true }, "peer"), queued(1, "<task-notification>x</task-notification>", { origin: undefined }),
    { ...queued(1, "Not queued"), attachment: { type: "other", prompt: "x", origin: { kind: "human" } } },
    user(1, "<system-reminder>x</system-reminder>", { isMeta: true }), user(1, "<local-command-caveat>x</local-command-caveat>", { isMeta: true }),
    user(1, "This session continues", { isCompactSummary: true }), typed(1, "This session continues", { isCompactSummary: true }),
    user(1, "<local-command-stdout>x</local-command-stdout>"), system(1, "<local-command-stdout>x</local-command-stdout>"), { ...system(1, command("/model")), subtype: "other" },
    user(1, "<bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>"), user(1, [block("[Request interrupted by user]")]),
    typed(1, "A subagent's prompt", { isSidechain: true }), user(1, command("/model"), { isSidechain: true }),
    said(1, [block(command("/model"))]), result(command("/model")),
    user(1, "<command-name></command-name>"), user(1, "<bash-input>half"),
  ];
  assert.deepEqual(await texts(...others), []);
  assert.deepEqual(await texts(typed(0, "Mine"), ...others, user(2, "<bash-input>ls</bash-input><bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>")), ["Mine", "!ls"]);
});

test("a reminder in a block of its own is left out, and one you typed isn't", async () => {
  const reminder = "<system-reminder>\nSay \"x\"\n</system-reminder>\n\n";
  assert.deepEqual(await texts(typed(1, [block(reminder), block("Go")]), typed(2, [block("x".repeat(20)), block(`${reminder}Go`)]), typed(3, reminder)),
    ["Go", `${"x".repeat(20)}\n${reminder}Go`, reminder]);
  assert.deepEqual(await texts(typed(1, [block(`<system-reminder>${"x".repeat(20000)}</system-reminder>`), block("Go")])), ["Go"]);
});

test("a message that another terminal sent through hc is left out", async () => {
  const note = '<hc from="t7 review" reach="hc send t7">Two bugs in "x"</hc>', paste = (text) => `\n\n<pasted_content id="a1b2">\n${text}\n</pasted_content id="a1b2">\n`;
  assert.deepEqual(await texts(typed(1, note), typed(2, paste(note)), typed(3, `<hc from="t7">${"x".repeat(20000)}</hc>`), typed(4, [block(note)]), queued(5, note)), []);
  const long = `<hc from="t7">"${'x "y" \\\\'.repeat(3000)}"</hc>`, spaces = [(text) => ` ${text}`, (text) => `\n\t ${text}\r\n\t`, (text) => `${text} \n${text}`];
  assert.ok(long.length > 10000);
  for (const text of [note, long]) for (const around of [(text) => text, ...spaces]) {
    assert.deepEqual(await texts(typed(1, around(text)), typed(2, paste(around(text))), typed(3, around(paste(text))), typed(4, [block(around(text))]), queued(5, around(text))), [], around(text).slice(0, 30));
  }
  const mine = [`Why does it say ${note}?`, `${note} What is this?`, paste(`See ${note}`), paste(`${note} What is this?`), `${paste(note)}What is this?`];
  assert.deepEqual(await texts(typed(1, `${long} What is this?`), typed(2, paste(`See ${long}`))), [null, null], "too long, but not only a note");
  assert.deepEqual(await texts(...mine.map((text, i) => typed(i, text))), mine.map(clean));
});

test("a command of an MCP server ends with (MCP), and no other name has a space", async () => {
  assert.deepEqual(await texts(user(1, command("/db:query (MCP)", "a b")), user(2, command("/db:query (MCP)")), user(3, command("/db query")), user(4, command("/db (MCP) x"))), ["/db:query (MCP) a b", "/db:query (MCP)"]);
});

test("the mark comes before the tags", async () => {
  const mine = [command("/model"), "<bash-input>ls</bash-input>", "<local-command-stdout>x</local-command-stdout>", "<task-notification>"];
  const messages = await read(...mine.map((text, i) => typed(i, text)));
  assert.deepEqual(messages.map(({ kind, text }) => [kind, text]), mine.map((text) => ["message", text]));
});

test("the /clear that started the session isn't listed", async () => {
  assert.deepEqual(await texts(user(1, command("/clear"))), []);
  assert.deepEqual(await texts(user(1, "<local-command-caveat>x</local-command-caveat>", { isMeta: true }), system(1, command("/clear")), typed(2, "Go"), user(3, command("/clear"))), ["Go", "/clear"]);
  assert.deepEqual(await texts(typed(1, "/clear")), [], "in whatever form");
});

test("text comes out exactly as typed", async () => {
  const hard = ['"quotes" and \\"escaped\\"', "\\", "\\\\", '\\"', "C:\\new\\table \\u0041 \\n", "ñ á ü 日本語", "👩‍👩‍👧 🇵🇷 👍🏽", "a\n\n\tb\n", "  spaces  ", "%s %d & $1 `x` $(id)", "\u2028 \ue000", '{"type":"user","origin":{"kind":"human"}}', "a\\001b", "]}[{,:"];
  assert.deepEqual(await texts(...hard.map((text, i) => typed(i, text))), hard);
  assert.deepEqual(await texts(...hard.map((text, i) => queued(i, [block(text)], { source_uuid: `q${i}` }))), hard);
  assert.deepEqual(await texts(...hard.map((text, i) => user(i, command("/x", `a${text}z`)))), hard.map((text) => `/x a${text}z`));
  assert.deepEqual(await texts(...hard.map((text, i) => user(i, `<bash-input>a${text}z</bash-input>`))), hard.map((text) => `!a${text}z`));
  assert.deepEqual(await texts(typed(1, [block("One"), block("Two\n"), block("Three")])), ["One\nTwo\n\nThree"]);
});

test("control characters are removed, and line breaks are kept", () => {
  assert.equal(clean("a\ud83d b\ude00 \ud83d\ude00 \ud83d\u0000\ude00"), "a\ufffd b\ufffd 😀 😀", "Herdr takes no half of a character");
  assert.equal(clean("a\u001b[31mb\u0000\u0007\u007f\u009bc\td\r\ne\rf\ng"), "a[31mbc\td\ne\nf\ng");
});

test("what could mislead shows as a mark, and emoji stay", () => {
  const tags = (text) => [...text].map((char) => String.fromCodePoint(0xe0000 + char.charCodeAt(0))).join(""), END = "\u{e007f}", SCOTLAND = `\u{1f3f4}${tags("gbsct")}${END}`;
  for (const char of [..."\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u{e0001}\u{e0041}\u{e007f}"]) assert.equal(visible(`a${char}b`), "a\ufffdb", char.codePointAt(0).toString(16));
  const fine = `👩‍👩‍👧 🇵🇷 👍🏽 ${SCOTLAND} 🏴 ñ 日本 مرحبا`;
  assert.equal(visible(fine), fine);
  for (const text of [tags("run"), `🏳${tags("gbsct")}${END}`, `🏴${tags("gbsct")}`, `🏴${tags("run this")}${END}`]) assert.match(visible(text), /^(🏳|🏴)?\ufffd+$/u);
  const text = `rm \u202egpj.exe ${tags("x")}`, message = { id: "1", at: null, kind: "message", images: 0, text: clean(text) };
  const [row] = history({ collector: { prompts: { state: "ok", messages: [message] } }, opened: new Set(["1"]) }, START).rows;
  assert.deepEqual([row.start, row.text], ["rm \ufffdgpj.exe \ufffd", text], "Copy has the exact text");
});

test("a paste shows without Claude Code's tags, and nothing in it is lost", async () => {
  const paste = (text, id = "a1b2") => `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">`;
  const cases = [
    [`Look:\n\n${paste("one\n  two")}\n`, "Look:\n\none\n  two"],
    [`\n\n${paste("  one")}\n\nAnd this`, "  one\n\nAnd this"],
    [`${paste("one", "0001")}\n\n${paste("two", "0002")}\n`, "one\n\ntwo"],
    [paste(`keep ${paste("inner", "ffff")}`), `keep ${paste("inner", "ffff")}`],
    ['Typed <pasted_content id="a1b2">\nby hand\n', 'Typed <pasted_content id="a1b2">\nby hand\n'],
    ['<pasted_content id="a1b2">\nx\n</pasted_content id="0000">', '<pasted_content id="a1b2">\nx\n</pasted_content id="0000">'],
    ['<pasted_content id="a1b2" path="/x">\nx\n</pasted_content id="a1b2">', '<pasted_content id="a1b2" path="/x">\nx\n</pasted_content id="a1b2">'],
  ];
  assert.deepEqual(await texts(...cases.map(([text], i) => typed(i, text))), cases.map(([, shown]) => shown));
});

test("images keep their text, and their data stays in the shell", async () => {
  const data = SECRET.repeat(2e5);
  const messages = await read(
    typed(1, [block("Look [Image #1]"), image(data)]), typed(2, [image(data), image(data)]), queued(3, [block("And this"), image(data)]),
    typed(4, [image(data), block("One"), image(data), block("Two")]),
  );
  assert.deepEqual(messages.map(({ text, images }) => [text, images]), [["Look [Image #1]", 1], ["", 2], ["And this", 1], ["One\nTwo", 2]]);
  assert.ok(outputs.every((output) => !output.includes(SECRET) && output.length < 2000));
});

test("a copy of a transcript in a tool's result adds nothing", async () => {
  const copy = [typed(1, "Copied"), queued(2, "Copied"), user(3, command("/copied")), user(4, "<bash-input>copied</bash-input>")];
  const fakes = [
    result(lines(...copy)), result([block(lines(...copy))]), ...copy.map((entry) => result("ok", { toolUseResult: entry })), result("ok", { toolUseResult: { file: lines(...copy), content: command("/copied"), list: copy } }),
    said(5, [{ type: "tool_use", id: "toolu_1", name: "Write", input: { content: command("/copied"), origin: { kind: "human" }, entry: copy[0] } }]),
    { type: "attachment", attachment: { type: "hook_success", content: command("/copied"), stdout: lines(...copy), entry: copy[1] }, timestamp: at(6) },
    { type: "progress", data: { message: copy[0] }, timestamp: at(7) },
  ];
  assert.deepEqual(await texts(...fakes), []);
  assert.deepEqual(await texts(typed(0, "Mine"), ...fakes, typed(8, lines(...copy))), ["Mine", lines(...copy)]);
});

test("the latest 200, newest first", async () => {
  const { messages } = await promptsOf(lines(user(0, command("/clear")), ...Array.from({ length: 205 }, (_, i) => typed(i + 1, `n${i + 1}`))));
  assert.deepEqual([messages.length, messages[0].text, messages.at(-1).text], [200, "n205", "n6"]);
});

test("a text over 10,000 bytes has only its time", async () => {
  const fits = ["x".repeat(10000), "ñ".repeat(5000), '"'.repeat(3000)];
  assert.deepEqual(await texts(...fits.map((text, i) => typed(i, text))), fits);
  const long = ["x".repeat(10001), "ñ".repeat(5001), `${"x".repeat(9999)}"`, '"x'.repeat(5001), "\\".repeat(1e6)];
  const messages = await read(...long.map((text, i) => typed(i, text)), typed(6, [block("x".repeat(6000)), block("x".repeat(6000))]),
    user(7, command("/x", long[0])), user(8, `<bash-input>${long[0]}</bash-input>`), user(9, `<bash-stdout>${long[0]}</bash-stdout>`), typed(10, "Short"));
  assert.deepEqual(messages.map(({ kind, text }) => [kind, text]), [...long, 6].map(() => ["message", null]).concat([["command", null], ["shell", null], ["message", "Short"]]));
  assert.ok(messages.every((message) => message.at));
});

/** What a refresh takes at least. */
const small = () => promptsOf(lines(typed(1, "Go")));

test("huge lines are read soon", async () => {
  const code = '  "key": "va\\\\lue",\n\tconst x = {"a": [1]};\n\\', long = code.repeat(2e6 / code.length);
  const content = lines(typed(1, [block("Go"), image("A".repeat(5e6))]), typed(2, long), typed(3, "x", { extra: Array(3e5).fill(1) }), typed(4, "\n".repeat(4900)), typed(5, "<pasted_content id=".repeat(500)));
  await areSoon({ small, huge: async () => assert.equal((await promptsOf(content)).messages.length, 5) }, (usual) => Math.max(5000, 7 * usual));
});

test("a line with very many images is read soon", async () => {
  const content = lines(typed(1, "Go", { extra: Array.from({ length: 10000 }, () => ({ data: "A".repeat(1100) })) }));
  await areSoon({ small, images: async () => assert.deepEqual((await promptsOf(content)).messages.map(({ text }) => text), ["Go"]) }, (usual) => Math.max(5000, 7 * usual));
});

test("only time, kind and text leave the shell", async () => {
  const extra = { cwd: `/${SECRET}`, gitBranch: SECRET, sessionId: SECRET, toolUseResult: { stdout: SECRET } };
  await promptsOf(lines(
    typed(1, "Mine", extra), typed(2, [block("Mine too"), image(SECRET)], { ...extra, uuid: SECRET }), { ...queued(3, "Queued", { source_uuid: `q${SECRET}`, imagePasteIds: [SECRET] }), ...extra },
    user(4, `${command("/model")}`, extra), user(5, `<command-message>${SECRET}</command-message>\n<command-name>/x</command-name>`, extra), user(6, `<bash-input>ls</bash-input><bash-stdout>${SECRET}</bash-stdout>`, extra),
    user(7, `<bash-stdout>${SECRET}</bash-stdout>`), said(8, [block(SECRET)]), result(SECRET, extra), user(9, SECRET, { origin: { kind: "peer" } }), user(9, SECRET), typed(9, SECRET, { isSidechain: true }),
    typed(9, `<hc from="${SECRET}">${SECRET}</hc>`), typed(10, "x", { timestamp: SECRET }),
  ) + JSON.stringify(typed(11, SECRET)).slice(0, -5));
  assert.deepEqual(printed(), [...[[1, "message", 0, "Mine"], [2, "message", 1, "Mine too"], [3, "message", 0, "Queued"], [4, "command", 0, "/model"], [5, "command", 0, "/x"], [6, "shell", 0, "!ls"]]
    .map(([seconds, kind, images, text]) => `P\t${at(seconds)}\t${kind}\t${images}\t0\t${text}`), "P\t\tmessage\t0\t0\tx"]);

  await promptsOf(lines(user(1, SECRET)));
  for (const output of outputs) assert.ok(!output.includes(SECRET));
});

test("nothing typed yet is not the same as a format that changed", async () => {
  const sessions = {
    "an empty file": "", "no prompt": lines({ type: "mode", mode: "normal" }), "a half-written first line": '{"type":"mo', "half a key": '{"ty',
    "only others": lines(user(1, "x", { origin: { kind: "task-notification" } }), said(2), result("ok"), user(3, "x", { isCompactSummary: true }), user(4, "<local-command-stdout>x</local-command-stdout>"), user(5, [block("[Request interrupted by user]")])),
    "only a sender through hc": lines(typed(1, '<hc from="t7">x</hc>')), "a half-written prompt": JSON.stringify(typed(1, "Go")).slice(0, -3),
  };
  for (const [name, content] of Object.entries(sessions)) assert.equal(await stateOf(content), "empty", name);
  const entries = [typed(1, "Go"), said(2)], rename = (from, to) => lines(...entries).replaceAll(`"${from}":`, `"${to}":`);
  const changes = {
    "no mark": lines(user(1, "Go"), said(2)), "no mark, in blocks": lines(user(1, [block("Go"), image()])), "no mark, and long": lines(user(1, "x".repeat(20000))),
    "after /clear": lines(user(0, command("/clear")), user(1, "Go")), "origin renamed": rename("origin", "source"), "kind renamed": rename("kind", "sort"), "type renamed": rename("type", "class"),
    "a space after colons": lines(user(1, "Go")).replaceAll('":', '": '),
  };
  for (const [name, content] of Object.entries(changes)) assert.equal(await stateOf(content), "unreadable", name);
});

test("a half-written last line waits for the next read", async () => {
  const next = lines(typed(2, "Second")), file = main(lines(typed(1, "First")) + next.slice(0, -4)), c = reading(), { prompts } = c;
  await refresh(c);
  assert.deepEqual(prompts.messages.map(({ text }) => text), ["First"]);
  const [{ id }] = prompts.messages;
  appendFileSync(file, next.slice(-4));
  assert.equal(await refresh(c), true);
  assert.deepEqual(prompts.messages.map(({ text }) => text), ["Second", "First"]);
  assert.equal(prompts.messages[1].id, id, "an open message stays the same one");
});

test("each message has its own id", () => {
  const row = (time, text) => `P\t${time}\tmessage\t0\t0\t${text}\n`;
  const messages = parsePrompts(row(at(1), "a") + row(at(1), "b") + row("", "c"));
  assert.deepEqual(messages.map((each) => each.at), [null, START + 1000, START + 1000]);
  assert.equal(new Set(messages.map((each) => each.id)).size, 3);
});

test("a file that can't be read", { skip: CANT_LOCK }, async () => {
  lock(main(lines(typed(1, "Go"))));
  const c = reading();
  await refresh(c);
  assert.equal(c.prompts.state, "unreadable");
  assert.deepEqual(printed(), []);
});

test("escapes in any form, CRLF and invisible characters", async () => {
  const raw = (text) => lines(typed(1, "@")).replace('"@"', `"${text}"`);
  assert.deepEqual(await texts(raw("\\u00f1 \\ud83d\\ude00 \\u0022q\\u0022 \\u005cn \\/ \\u000a."), raw("\\\\u00f1")), ['ñ 😀 "q" \\n / \n.', "\\u00f1"]);
  assert.deepEqual(await texts(typed(1, "half \ud83d"), typed(2, "\u0000a\u001b[31m\u0001\u0002\u007f\u0101\u0102\u0103")), ["half \ufffd", "a[31m\u0101\u0102\u0103"]);
  assert.deepEqual(await texts(typed(1, "a\r\nb"), typed(2, "\u2028I\u2028"), typed(3, "I")), ["a\nb", "\u2028I\u2028", "I"]);
  assert.deepEqual(await texts(lines(typed(1, "One"), user(2, command("/x", "y"))).replaceAll("\n", "\r\n")), ["One", "/x y"], "lines that end as on Windows");
  // As stored, \\u00f1 takes 6 bytes.
  assert.deepEqual(await texts(raw("\\u00f1".repeat(1666)), raw("\\u00f1".repeat(1667))), ["ñ".repeat(1666), null]);
});

test("the limit, to the byte", async () => {
  const fits = [`${"x".repeat(9998)}"y`, `"${"x".repeat(9999)}`, "\\".repeat(5000), "\n".repeat(4999) + "x", "😀".repeat(2500), `${"x".repeat(9998)}"`];
  const long = [`${"x".repeat(9999)}"`, `"${"x".repeat(10000)}`, `${"\\".repeat(5000)}x`, "😀".repeat(2500) + "x"];
  assert.deepEqual((await texts(...[...fits, ...long].map((text, i) => typed(i, text)))).map((text) => text?.length ?? null), [...fits.map((text) => text.replace(/^\n+x$/, text).length), ...long.map(() => null)]);
  assert.deepEqual(await texts(typed(1, [block("x".repeat(5000)), block("y".repeat(5000))]), typed(2, [block("x".repeat(5000)), block("y".repeat(5001))])), [`${"x".repeat(5000)}\n${"y".repeat(5000)}`, null]);
});

test("a command in a list of blocks counts only if nothing else was typed", async () => {
  const listed = user(1, [block(command("/model"))]);
  assert.deepEqual(await texts(listed), ["/model"]);
  assert.deepEqual(await texts(user(1, "No mark"), listed), ["/model"]);
  assert.deepEqual(await texts(listed, typed(2, "Go")), ["Go"]);
});

test("only the main transcript is read for this", async () => {
  main(lines(typed(1, "Mine")));
  meta("a1");
  agent("a1", lines(typed(1, SECRET), user(2, command(`/${SECRET}`))));
  const c = reading();
  await refresh(c);
  assert.deepEqual(c.prompts.messages.map(({ text }) => text), ["Mine"]);
  assert.ok(!outputs.join("").includes(SECRET));
});

test("with the section off nothing is read, and turning it off drops the text", async () => {
  const file = main(lines(typed(1, SECRET))), c = reading({ on: false });
  const isHere = () => JSON.stringify([c.prompts, c.transcript, c.left, c.result]).includes(SECRET);
  assert.equal(await refresh(c), false);
  assert.deepEqual([calls.includes("messages"), c.prompts.state, c.prompts.messages], [false, null, []]);
  assert.ok(!outputs.join("").includes(SECRET));

  assert.equal(c.showMessages(true), true);
  assert.equal(c.showMessages(true), false);
  assert.equal(await refresh(c), true, "though nothing changed");
  assert.deepEqual(c.prompts.messages.map(({ text }) => text), [SECRET]);
  assert.equal(await refresh(c), false);
  assert.equal(outputs.filter((output) => output.includes(SECRET)).length, 1, "read once");

  c.showMessages(false);
  assert.ok(!isHere());
  appendFileSync(file, lines(typed(2, "More")));
  const before = outputs.length;
  await refresh(c);
  assert.ok(!outputs.slice(before).join("").includes(SECRET) && !isHere());

  // Off while a read is going on.
  c.showMessages(true);
  const going = refresh(c);
  if (c.prompts.ask) while (!c.prompts.run) await new Promise(setImmediate);
  c.showMessages(false);
  await going;
  assert.deepEqual([c.prompts.state, isHere()], [null, false]);
  assert.ok(outputs.slice(before).join("").includes(SECRET), "it had been read");
});

test("a hidden panel reads nothing", async () => {
  main(lines(typed(1, "Go")));
  const c = reading();
  assert.equal(await c.collect("t1c", { visible: false }), null);
  assert.equal(await c.readMessages(), false);
  assert.deepEqual(calls, []);
});

test("after /clear it starts again, and a session without a transcript has nothing typed yet", async () => {
  main(lines(typed(1, "Before")));
  const c = reading(), said = async () => { await refresh(c); return [c.prompts.state, c.prompts.messages.map(({ text }) => text)]; };
  assert.deepEqual(await said(), ["ok", ["Before"]]);
  register(claude, { sessionId: SIDE });
  assert.deepEqual(await said(), ["empty", []]);
  main(lines(user(1, command("/clear")), typed(2, "After")), SIDE);
  assert.deepEqual(await said(), ["ok", ["After"]]);
});

test("another session drops the text at once, though nobody asks for the messages", async () => {
  main(lines(typed(1, SECRET)));
  const c = reading();
  await refresh(c);
  assert.equal(c.prompts.messages.length, 1);
  register(claude, { sessionId: SIDE });
  main(lines(typed(2, "After")), SIDE);
  await c.collect("t1c"); // The panel was hidden meanwhile.
  assert.ok(!JSON.stringify(c.prompts).includes(SECRET));
  await c.readMessages();
  assert.deepEqual(c.prompts.messages.map(({ text }) => text), ["After"]);
});

test("the text goes with the last good result, once the session can't be listed", async () => {
  let broken = false, now = START;
  main(lines(typed(1, "Go")));
  const c = reading({ now: () => now, exec: (...args) => (broken ? Promise.reject(new Error("timeout")) : exec(...args)) }), kept = [];
  await refresh(c);
  broken = true;
  for (let i = 0; i < 3; i++) { await refresh(c); kept.push([c.result.state, c.prompts.messages.length]); }
  assert.deepEqual([kept, c.prompts.state, c.transcript], [[["empty", 1], ["empty", 1], ["unreadable", 0]], null, null]);
  broken = false;
  now += 60000; // For that long, Windows' reader leaves the messages out of its runs.
  await refresh(c);
  assert.deepEqual(c.prompts.messages.map(({ text }) => text), ["Go"]);
});

test("a transcript that moves to another folder keeps its messages", async () => {
  const file = main(lines(typed(1, "Go"))), c = reading();
  await refresh(c);
  write("projects/-other/.keep", "");
  renameSync(file, join(home, ".claude", `${folder(NEW, "-other")}.jsonl`));
  await refresh(c);
  assert.deepEqual([c.prompts.state, c.prompts.messages[0].text], ["ok", "Go"]);
});

test("messages that can't be understood leave the agents alone", async () => {
  main(lines(user(1, "No mark")));
  meta("a1");
  const c = reading();
  for (let i = 0; i < 5; i++) {
    await c.collect("t1c");
    await c.readMessages();
    assert.deepEqual([c.prompts.state, c.result.state, c.result.agents.length, c.left.failed], ["unreadable", "ok", 1, false]);
  }
});

test("a preview has no line breaks or wide gaps, and never half a character", () => {
  assert.equal(preview("\n\n  Fix\n\n\n\tthis   now \n"), "Fix this now");
  assert.equal(preview("a".repeat(999) + "😀"), "a".repeat(999));
  assert.equal(preview(" ".repeat(5000) + "late"), "late");
  assert.deepEqual([cut("ab😀", 3), cut("ab😀", 4), cut("ab", 9)], ["ab", "ab😀", "ab"]);
});

test("what the section says for each state", () => {
  const say = (session) => history({ opened: new Set(), showsAll: false, ...session }, START);
  const of = (state, session) => say({ collector: { prompts: { state, messages: [] } }, ...session }).message;
  assert.equal(say({ collector: null, message: "No Claude Code session in this tab." }).message, "No Claude Code session in this tab.");
  assert.equal(of(null, { message: "No Claude Code session in this tab." }), "No Claude Code session in this tab.", "Claude was closed");
  assert.deepEqual([of(null, { message: null }), of(null, { message: "Loading…" })], ["Loading…", "Loading…"], "the first read");
  assert.equal(of("empty", { message: null }), "Nothing typed in this session yet.");
  assert.deepEqual([of("unreadable", { message: null }), of(null, { message: "Windows blocked a file:", unreadable: true })], Array(2).fill("Can't read your messages."));
  assert.equal(of("unsure", { message: null }), "Can't tell which Claude Code session is this tab's.");
});

test("the button counts the messages, and says so when there may be more than those", () => {
  const label = (count, showsAll = false) => history({ collector: { prompts: { state: "ok", messages: Array.from({ length: count }, (_, i) => ({ id: `${i}`, at: null, kind: "message", images: 0, text: "x" })) } }, opened: new Set(), showsAll }, START).toggle;
  assert.deepEqual([label(5), label(6), label(31), label(200), label(31, true)], ["", "Show all 6", "Show all 31", "Show last 200", "Show last 5"]);
});

// From here on, when the reader runs the script, with a made-up one and a made-up clock.
function fake() {
  const state = { now: 0, runs: [] };
  state.prompts = new Prompts({ now: () => state.now, ask: (file, options) => new Promise((done, fail) => state.runs.push({ file, options, fail, done: (text, code = 0) => done(code ? null : text ? `P\t${at(1)}\tmessage\t0\t0\t${text}\n` : "") })) });
  state.prompts.turn(true);
  state.texts = () => state.prompts.messages.map(({ text }) => text);
  /** One read from start to end. False when the script didn't run. */
  state.go = async (next, text, code) => {
    const before = state.runs.length, reading = state.prompts.read(next);
    state.runs[before]?.done(text, code);
    await reading;
    return state.runs.length > before;
  };
  return state;
}

test("it reads only when asked, and when the transcript changes", async () => {
  const f = fake();
  assert.deepEqual([f.runs.length, f.prompts.state], [0, null]);
  assert.equal(await f.prompts.read(null), false);
  assert.equal(f.runs.length, 0);
  assert.equal(await f.go(transcript("1"), "a"), true);
  assert.deepEqual([f.runs[0].file.path, f.runs[0].options.timeout], [PATH, 9500]);
  assert.equal(await f.go(transcript("1"), "b"), false);
  assert.equal(await f.go(transcript("2"), "c"), true);
  assert.deepEqual([f.prompts.state, f.texts()], ["ok", ["c"]]);
});

test("dropping the text also discards a read that is going", async () => {
  const f = fake();
  await f.go(transcript("1"), "a");
  const reading = f.prompts.read(transcript("2"));
  f.prompts.turn(false);
  assert.deepEqual([f.prompts.state, f.texts()], [null, []]);
  f.runs[1].done("late");
  assert.equal(await reading, false);
  assert.deepEqual([f.prompts.state, f.texts()], [null, []]);
  assert.ok(!JSON.stringify(f.prompts).includes("late"));
  assert.equal(await f.go(transcript("2"), "b"), false, "nothing is read while it's off");
  f.prompts.turn(true);
  assert.equal(await f.go(transcript("2"), "b"), true, "turned on again");
  assert.deepEqual(f.texts(), ["b"]);
});

test("another session, or none, starts again", async () => {
  const f = fake();
  await f.go(transcript("1"), "a");
  const reading = f.prompts.read(transcript("2"));
  assert.equal(await f.prompts.read({ session: "b", file: null }), true);
  f.runs[1].done("late");
  assert.equal(await reading, false);
  assert.deepEqual([f.prompts.state, f.texts()], ["empty", []], "no transcript yet");
  await f.go(transcript("1", { session: "b" }), "b");
  assert.deepEqual(f.texts(), ["b"]);
  await f.prompts.read({ session: "b", file: null });
  assert.deepEqual(f.texts(), ["b"], "a transcript that is being moved keeps its text");
  assert.equal(await f.prompts.read(null), true);
  assert.deepEqual([f.prompts.state, f.texts()], [null, []]);
});

test("reads don't overlap, and a stuck one is replaced after 10 s", async () => {
  const f = fake(), stuck = f.prompts.read(transcript("1"));
  await f.prompts.read(transcript("2"));
  assert.equal(f.runs.length, 1);
  f.now = 10000;
  const retry = f.prompts.read(transcript("2"));
  assert.equal(f.runs.length, 2);
  f.runs[0].done("old");
  assert.equal(await stuck, false);
  f.runs[1].done("new");
  assert.equal(await retry, true);
  assert.deepEqual(f.texts(), ["new"]);
});

test("a big transcript that grows is read again every 10 s", async () => {
  const f = fake(), big = (stamp, size = 21e6, inode = "1") => transcript(stamp, { size, inode });
  assert.equal(await f.go(big("1"), "a"), true);
  f.now = 9999;
  assert.equal(await f.go(big("2"), "a"), false);
  assert.equal(await f.go(big("3", 20.5e6), "a"), true, "it got shorter");
  assert.equal(await f.go(big("4", 21e6, "2"), "a"), true, "another file");
  f.now = 20000;
  assert.equal(await f.go(big("5"), "a"), true);
  f.now = 0;
  assert.equal(await f.go(big("6"), "a"), true, "the clock went back");
});

test("a failure keeps the messages until the third in a row, and then tries every 10 s", async () => {
  const f = fake();
  await f.go(transcript("1"), "a");
  await f.go(transcript("2"), "", 4);
  const timeout = f.prompts.read(transcript("2"));
  f.runs.at(-1).fail(new Error("timeout"));
  await timeout;
  assert.deepEqual([f.prompts.state, f.texts()], ["ok", ["a"]]);
  await f.go(transcript("2"), "b");
  assert.deepEqual(f.texts(), ["b"], "a good read starts the count again");
  for (let i = 0; i < 3; i++) assert.equal(await f.go(transcript("3"), "", 4), true);
  assert.deepEqual([f.prompts.state, f.texts()], ["unreadable", []]);
  assert.equal(await f.go(transcript("4"), "c"), false);
  f.now = 10000;
  assert.equal(await f.go(transcript("4"), "c"), true);
  assert.deepEqual([f.prompts.state, f.texts()], ["ok", ["c"]]);
});

test("a first failure says so at once", async () => {
  const f = fake();
  await f.go(transcript("1"), "", 4);
  assert.equal(f.prompts.state, "unreadable");
  await f.go(transcript("1"), "");
  assert.equal(f.prompts.state, "empty");
});

test("one that keeps failing is tried ever less often while it stays the same, and 10 s after it changes", async () => {
  const f = fake(), tries = [];
  for (const end = 1500e3; f.now < end; f.now += 1000) if (await f.go(transcript("1"), "", 4)) tries.push(f.now / 1000);
  assert.deepEqual(tries, [0, 1, 2, 12, 42, 102, 402, 702, 1002, 1302]);
  assert.equal(await f.go(transcript("2"), "", 4), true, "it changed");
  f.now += 9999;
  assert.equal(await f.go(transcript("3"), "", 4), false);
  f.now += 1;
  assert.equal(await f.go(transcript("3"), "a"), true);
  assert.deepEqual(f.texts(), ["a"]);
});

test("the same when they come with the refreshes", () => {
  const f = { now: 0 }, prompts = new Prompts({ now: () => f.now }), tries = [];
  prompts.turn(true);
  const go = (next) => {
    const run = prompts.begin(next);
    if (run) prompts.take(run, next, { file: next.file, lines: null });
    return Boolean(run);
  };
  for (; f.now < 500e3; f.now += 1000) if (go(transcript("1"))) tries.push(f.now / 1000);
  assert.deepEqual(tries, [0, 1, 2, 12, 42, 102, 402]);
  assert.equal(go(transcript("2")), true, "it changed");
});

test("a session that may be another tab's shows nothing, and is read once it's known", async () => {
  const f = fake(), unsure = { session: "a", file: null, unsure: true };
  await f.go(transcript("1"), "a");
  const reading = f.prompts.read(transcript("2"));
  assert.equal(await f.go(unsure), false);
  f.runs[1].done("late");
  await reading;
  assert.deepEqual([f.prompts.state, f.texts()], ["unsure", []]);
  assert.equal(await f.prompts.read(unsure), false, "no news");
  await f.go(transcript("2"), "b");
  assert.deepEqual([f.prompts.state, f.texts()], ["ok", ["b"]]);
});
