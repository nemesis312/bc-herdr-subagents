// How much Windows writes down about the reader: each start of PowerShell leaves its whole command line in the PC's event
// log, several times. It only prints, like speed.js, and it runs on its own, as it counts every entry of its time.
//   node test/windows/log.js
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Collector } from "../../mods/subagents/collect.js";
import { WindowsReader } from "../../mods/subagents/reader-windows.js";
import { Reader, SCRIPT, exec, logged, startTerminal } from "../system-windows.js";

const SESSION = "11111111-1111-4111-8111-111111111111", REFRESHES = 30;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const { pid, children: [claude], stop } = await startTerminal(1);

// On GitHub's machines, which have no Claude Code, the files go where Claude Code's do. So the script gets the arguments it
// has for a person, and has to find that folder itself. Anywhere else they go in a temporary folder, one more argument.
const USUAL = process.env.GITHUB_ACTIONS === "true" && !existsSync(join(homedir(), ".claude"));

/** The bytes in use in a log's file, which itself grows 1 MB at a time. It has a header and parts of 64 KB, and each part
 *  says where its free space starts. An entry is never split, so a long one can leave most of a part empty. */
function used(path) {
  const file = readFileSync(path), parts = file.readUInt16LE(42), last = 4096 + (parts - 1) * 65536;
  if (file.toString("latin1", last, last + 8) !== "ElfChnk\0") throw new Error("The log's file has another format");
  return last + file.readUInt32LE(last + 48) - 4096;
}

/** A session where one agent writes between two refreshes, and the rest ended an hour ago. */
async function measure(count) {
  const temporary = mkdtempSync(join(tmpdir(), "subagents-log-")), home = USUAL ? homedir() : temporary, project = join(home, ".claude/projects/C--Users-someone-projects-app"), agents = join(project, SESSION, "subagents");
  try {
    mkdirSync(agents, { recursive: true });
    mkdirSync(join(home, ".claude/sessions"));
    writeFileSync(join(home, ".claude/sessions", `${claude.pid}.json`), JSON.stringify({ pid: claude.pid, sessionId: SESSION, startedAt: Date.now(), entrypoint: "cli", status: "busy" }));
    const line = () => `${JSON.stringify({ type: "user", message: { role: "user", content: "Go" }, cwd: home, timestamp: new Date().toISOString() })}\n`;
    writeFileSync(join(project, `${SESSION}.jsonl`), line());
    const before = Date.now() / 1000 - 3600, file = (n, end) => join(agents, `agent-a${(0x1234567890abcdn + BigInt(n)).toString(16)}${end}`);
    for (let n = 0; n < count; n++) {
      writeFileSync(file(n, ".meta.json"), JSON.stringify({ agentType: "made-up", description: "A made-up task", finished: n > 0 }));
      writeFileSync(file(n, ".jsonl"), line());
      for (const end of [".meta.json", ".jsonl"]) utimesSync(file(n, end), before, before);
    }
    await sleep(3000);
    const lengths = [], seen = (command, args, options) => { lengths.push([command, ...args].join(" ").length); return exec(command, args, options); };
    const collector = new Collector({ reader: new (USUAL ? WindowsReader : Reader)({ exec: seen, home, script: SCRIPT, pids: () => ({ foreground: claude.pid, own: pid }) }) });
    // On a slow PC the first load can take several runs.
    for (let n = 0; n < 10 && (await collector.collect("t1")).state !== "ok"; n++);
    await sleep(3000);
    lengths.length = 0;
    const since = new Date();
    for (let n = 0; n < REFRESHES; n++) {
      appendFileSync(file(0, ".jsonl"), line());
      const { state } = await collector.collect("t1");
      if (state !== "ok") throw new Error(`A wrong result: ${state}`);
    }
    await sleep(2000);
    const entries = logged(since), copy = join(temporary, "copy.evtx"), ids = {};
    for (const { id } of entries) ids[id] = (ids[id] ?? 0) + 1;
    execFileSync("wevtutil", ["epl", "Windows PowerShell", copy, `/q:*[System[TimeCreated[@SystemTime>='${since.toISOString()}']]]`]);
    const typical = [...lengths].sort((a, b) => a - b)[Math.floor(lengths.length / 2)];
    console.log(`${count} agents, ${lengths.length} starts for ${REFRESHES} refreshes${USUAL ? "" : ", with one argument that only tests have"}`);
    console.log(`  command line: typical ${typical} characters, longest ${Math.max(...lengths)}`);
    console.log(`  entries: ${JSON.stringify(ids)}`);
    console.log(`  each start takes about ${(used(copy) / lengths.length / 1024).toFixed(1)} KB of the log`);
  } finally { for (const path of [temporary, ...(USUAL ? [join(home, ".claude")] : [])]) rmSync(path, { recursive: true, force: true }); }
}

try {
  for (const count of [5, 300]) await measure(count);
  console.log(execFileSync("wevtutil", ["gl", "Windows PowerShell"], { encoding: "utf8" }).split("\n").filter((line) => /maxSize|retention/.test(line)).join("\n"));
} finally { stop(); }
