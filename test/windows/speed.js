// Times whole runs of the Windows reader, start-up included, with the made-up transcripts of the first measurement
// (docs/plan-windows.md, task 1) and 300 agents, without and with "Your messages". It only prints: how
// fast a PC is says nothing about the code.
//   node test/windows/speed.js
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { Collector } from "../../mods/subagents/collect.js";
import { Reader, exec, startTerminal } from "../system-windows.js";
import { outputs } from "../made-up.js";

const SESSION = "11111111-1111-4111-8111-111111111111", PROJECT = "C--work-demo", START = Date.parse("2026-01-01T00:00:00Z");
const home = mkdtempSync(join(tmpdir(), "subagents-speed-")), project = join(home, ".claude/projects", PROJECT), agents = join(project, SESSION, "subagents");
const { pid, children: [claude], stop } = await startTerminal(1);

/** The sizes of its lines follow real ones: per MB, about 40 lines of replies and 300 others. Every `longEvery` messages
 *  there is one of 440 KB, like those with a screenshot. Every 10 messages there is one that the person typed, which is more than usual. */
function write(file, megabytes, longEvery) {
  const unit = 'Made-up text with \\"quotes\\", a path C:\\\\work\\\\demo, a line break\\n and an accent: ñ. ';
  const open = '{"parentUuid":"00000000-0000-4000-8000-000000000000","isSidechain":false,', close = '"uuid":"00000000-0000-4000-8000-000000000001","timestamp":"';
  const finish = '","userType":"external","entrypoint":"cli","cwd":"C:\\\\work\\\\demo","version":"2.1.0","gitBranch":"main"}\n';
  const others = [1, 12, 43, 43, 12, 43, 43, 55, 12, 43, 43, 88, 43].map((repeat) =>
    `${open}"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_0","content":"${unit.repeat(repeat)}"}]},${close}`);
  others.push(`${open}"type":"user","toolUseResult":{"type":"assistant","usage":{"output_tokens":999999}},${close}`);
  const long = `${open}"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","data":"${"iVBORw0K".repeat(55000)}"}}]},${close}`;
  const typed = `${open}"type":"user","origin":{"kind":"human"},"message":{"role":"user","content":"${unit}"},${close}`;
  const thinking = `{"type":"thinking","thinking":"${unit.repeat(24)}","signature":"${"QUJD".repeat(100)}"}`;
  const call = `{"type":"tool_use","id":"toolu_0","name":"Read","input":{"file_path":"C:\\\\work\\\\año.txt","usage":{"output_tokens":999999},"text":"${unit.repeat(28)}"}}`;
  const out = openSync(file, "w"), limit = megabytes * 2 ** 20 - 20 * 1024;
  let size = 0, n = 0, tokens = 0, prompts = 0;
  for (; size < limit; n++) {
    const time = new Date(START + n * 1000).toISOString();
    const before = `${open}"message":{"model":"${n % 5 ? "claude-made-up-1" : "claude-made-up-2"}","id":"msg_${n}","type":"message","role":"assistant","content":[`;
    const usage = `],"stop_reason":null,"usage":{"input_tokens":3,"cache_creation_input_tokens":700,"cache_read_input_tokens":${50000 + n},"output_tokens":`;
    const after = `,"service_tier":"standard"}},"requestId":"req_0","type":"assistant",${close}${time}","effort":"high${finish}`;
    size += writeSync(out, `${before}${thinking}${usage}1${after}${before}${call}${usage}${100 + n}${after}${longEvery && n % longEvery === 0 ? long + time + finish : ""}${n % 10 === 0 ? typed.replace("000001", String(n).padStart(6, "0")) + time + finish : ""}${others.map((other) => other + time + finish).join("")}`);
    tokens += 100 + n;
    if (n % 10 === 0) prompts++;
  }
  closeSync(out);
  return { tokens, replies: n, prompts: Math.min(prompts, 200) };
}
const median = (numbers) => [...numbers].sort((a, b) => a - b)[Math.floor((numbers.length - 1) / 2)];

try {
  mkdirSync(agents, { recursive: true });
  mkdirSync(join(home, ".claude/sessions"));
  writeFileSync(join(home, ".claude/sessions", `${claude.pid}.json`), JSON.stringify({ pid: claude.pid, sessionId: SESSION, startedAt: Date.now(), entrypoint: "cli", status: "busy" }));
  for (let n = 1; n <= 300; n++) {
    const base = join(agents, `agent-a${n}`);
    writeFileSync(`${base}.meta.json`, JSON.stringify({ agentType: "made-up", description: "A made-up task. ".repeat(13), toolUseId: "toolu_0", spawnDepth: 1 }));
    writeFileSync(`${base}.jsonl`, '{"type":"user","timestamp":"2026-01-01T00:00:00.000Z"}\n');
    for (const end of [".meta.json", ".jsonl"]) utimesSync(base + end, START / 1000, START / 1000);
  }
  console.log(`${cpus().length} processors. Whole runs in ms, as the panel waits for them, with 300 agents`);
  const file = join(project, `${SESSION}.jsonl`);
  for (const [name, megabytes, longEvery] of [["1 MB", 1, 0], ["20 MB", 20, 2], ["20 MB, many replies", 20, 0], ["75 MB", 75, 9]]) {
    const { tokens, replies, prompts } = write(file, megabytes, longEvery), time = [];
    let now = 1e6;
    const runs = Object.fromEntries(["first", "changed", "same", "behind a shell"].flatMap((kind) => [[kind, []], [`${kind}, messages`, []]]));
    const reader = (front) => new Reader({ exec, home, now: () => Date.now() + now, pids: () => ({ foreground: front, own: pid }) });
    const timed = async (what, collector) => {
      const kind = collector.prompts.on ? `${what}, messages` : what;
      now += 60000; // So a transcript over 20 MB doesn't wait, and branches are due.
      const started = performance.now(), result = await collector.collect("t1");
      runs[kind].push(Math.round(performance.now() - started));
      const said = Object.values(result.main?.models ?? {}).reduce((sum, { output }) => sum + output, 0);
      if (said !== tokens || result.agents.length !== 300) throw new Error(`${name}: a wrong result, ${result.state}`);
      if (collector.prompts.messages.length !== (collector.prompts.on ? prompts : 0)) throw new Error(`${name}: ${collector.prompts.messages.length} messages, ${collector.prompts.state}`);
    };
    // Without and with them by turns, as a PC isn't always as fast.
    for (let n = 0; n < 4; n++) for (const on of [false, true]) {
      const [front, behind] = [claude.pid, pid].map((each) => new Collector({ reader: reader(each), now: () => Date.now() + now }));
      for (const each of [front, behind]) each.showMessages(on);
      await timed("first", front);
      utimesSync(file, time.length + START / 1000, time.push(0) + START / 1000);
      await timed("changed", front);
      await timed("same", front);
      if (megabytes === 1) { await behind.collect("t1"); await timed("behind a shell", behind); }
    }
    console.log(`${name} (${(statSync(file).size / 2 ** 20).toFixed(1)} MB, ${replies} replies)`);
    for (const [kind, ms] of Object.entries(runs)) if (ms.length) console.log(`  ${kind.padEnd(24)} typical ${String(median(ms)).padStart(5)}   ${ms.join(", ")}`);
    outputs.length = 0;
  }
} finally {
  stop();
  rmSync(home, { recursive: true, force: true });
}
