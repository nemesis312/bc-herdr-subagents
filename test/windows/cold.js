// Temporary: where the time goes the first times PowerShell runs on a fresh PC, and what a slow start does to the panel.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Collector } from "../../mods/subagents/collect.js";
import { POWERSHELL, WHY, WindowsReader } from "../../mods/subagents/reader-windows.js";

const FOLDER = join(import.meta.dirname, "../../mods/subagents"), NEW = "11111111-1111-4111-8111-111111111111";
const home = mkdtempSync(join(tmpdir(), "cold-")), put = (path, text) => { const file = join(home, ".claude", path); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); };
const said = (id, text = "x") => JSON.stringify({ type: "assistant", timestamp: "2099-01-01T10:00:01.000Z", message: { id, role: "assistant", model: "claude-a", content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } } }) + "\n";
put(`sessions/${process.pid}.json`, JSON.stringify({ sessionId: NEW, startedAt: Date.parse("2099-01-01"), entrypoint: "cli", status: "busy" }));
put(`projects/-p/${NEW}.jsonl`, said("m") + said("n"));
const agent = (id, text) => { put(`projects/-p/${NEW}/subagents/agent-${id}.meta.json`, '{"agentType":"x","description":"y"}'); put(`projects/-p/${NEW}/subagents/agent-${id}.jsonl`, text); };
agent("a1", said("m"));

// The script, which also says on its error output when it began and how far it was, in ms.
let text = readFileSync(join(FOLDER, "reader.ps1"), "utf8").replaceAll("\r\n", "\n");
const edit = (from, to) => { if (text.split(from).length !== 2) throw new Error(from); text = text.replace(from, () => to); };
edit("$clock = [Diagnostics.Stopwatch]::StartNew()\n", "$clock = [Diagnostics.Stopwatch]::StartNew(); $said = [Collections.Generic.List[string]]::new(); $said.Add('process to script ' + [int]([DateTime]::Now - [Diagnostics.Process]::GetCurrentProcess().StartTime).TotalMilliseconds)\n");
edit("  Read-All\n", "  $said.Add('loaded at ' + $clock.ElapsedMilliseconds); Read-All; $said.Add('read at ' + $clock.ElapsedMilliseconds)\n");
edit("  $read = 0; $began = $clock.ElapsedMilliseconds\n", "  $read = 0; $began = $clock.ElapsedMilliseconds; $said.Add('first file at ' + $began)\n");
edit("\nexit 0", "\n[Console]::Error.Write($said -join ', ')\nexit 0");
const copy = join(home, "mod");
mkdirSync(copy);
writeFileSync(join(copy, "reader.ps1"), text);

let log = [];
/** `delay` gives the ms that a start of PowerShell takes longer. */
const execWith = (delay = () => 0) => (command, args, { timeout, cwd }) => new Promise((done) => {
  const isRun = args.includes("-File"), at = args.indexOf("-File"), wait = delay(isRun), started = performance.now();
  const given = !wait ? (isRun ? [...args, "-UserHome", home] : args)
    : isRun ? [...args.slice(0, at), "-Command", `[Threading.Thread]::Sleep(${wait}); & .\\reader.ps1 ${args.slice(at + 2).join(" ")} -UserHome '${home}'; exit $LASTEXITCODE`]
    : [...args.slice(0, -1), `[Threading.Thread]::Sleep(${wait}); ${args.at(-1)}`];
  execFile(command, given, { timeout, cwd, windowsHide: true, maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
    log.push(`${isRun ? `run (budget ${args[args.indexOf("-Budget") + 1]})` : "why"} ${Math.round(performance.now() - started)} of ${Math.round(timeout)} ms${error ? `, ${error.killed ? "stopped" : `code ${error.code}`}` : ""}${stdout.split("\n").includes("I") ? ", I" : ""}${stderr.startsWith("process") ? ` [${stderr}]` : ""}`);
    done({ code: error ? error.code ?? 1 : 0, stdout, stderr });
  });
});
async function load(name, delay, times) {
  const c = new Collector({ reader: new WindowsReader({ exec: execWith(delay), script: join(copy, "reader.ps1").replaceAll("\\", "/"), pids: () => ({ foreground: process.pid, own: process.pid }) }) }), states = [];
  for (let n = 0; n < times; n++) {
    log = [];
    const { state } = await c.collect("t1");
    states.push(`${state}${c.left.more ? " (more)" : ""}`);
    if (n < 3) console.log(`DIAG ${name} ${n + 1}: ${state}; ${log.join("; ")}`);
    if (state === "ok") break;
  }
  console.log(`DIAG ${name}: ${states.join(", ")}`);
}
for (let n = 1; n <= 3; n++) await load(`nothing slowed, load ${n}`, () => 0, 4);
for (const ms of [5000, 7000, 8500, 10000]) await load(`only the first start takes ${ms} ms more`, (() => { let n = 0; return () => (n++ ? 0 : ms); })(), 4);
if (process.argv[2]) {
  for (let n = 0; n < 30; n++) agent(`b${n.toString(16)}0`, Array.from({ length: 25 }, (_, i) => said(`m${i}`, "x ".repeat(10000))).join("").repeat(Number(process.argv[2])));
  for (const ms of [0, 1000, 2000, 3000, 5000]) await load(`many big files, each start takes ${ms} ms more`, () => ms, 12);
}
rmSync(home, { recursive: true, force: true });
