// Temporary: where the time goes on a real PowerShell 5.1.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POWERSHELL } from "../../mods/subagents/reader-windows.js";
import { SCRIPT, startTerminal } from "../system-windows.js";

const home = mkdtempSync(join(tmpdir(), "probe-")), S = "11111111-1111-4111-8111-111111111111", agents = join(home, ".claude/projects/C--w", S, "subagents");
const { pid, children: [claude], stop } = await startTerminal(1);
mkdirSync(agents, { recursive: true }); mkdirSync(join(home, ".claude/sessions"));
writeFileSync(join(home, ".claude/sessions", `${claude.pid}.json`), JSON.stringify({ sessionId: S, startedAt: Date.now(), entrypoint: "cli" }));
for (let n = 1; n <= 300; n++) for (const [end, text] of [[".meta.json", JSON.stringify({ agentType: "m", description: "A made-up task. ".repeat(13) })], [".jsonl", '{"type":"user","timestamp":"2026-01-01T00:00:00.000Z","cwd":"C:\\\\Windows"}\n']]) {
  writeFileSync(join(agents, `agent-a${n}${end}`), text); utimesSync(join(agents, `agent-a${n}${end}`), 1.7e9, 1.7e9);
}
let script = readFileSync(SCRIPT, "latin1");
const mark = (after, name) => { if (script.split(after).length !== 2) throw new Error(name); script = script.replace(after, () => `${after}\n$out.Add("X ${name} $($clock.ElapsedMilliseconds)")\n`); };
mark("$json.MaxJsonLength = [int]::MaxValue; $json.RecursionLimit = 1000", "json");
mark("if ($Known) { Read-Known }", "session+known");
mark("$transcripts = @(Find-Transcripts $session.id)", "list");
mark("[Array]::Sort($sizes, $order)", "stale");
mark("# With many, the rest are asked for again the next time, so that no run takes long.", "transcripts");
mark("if ($Branch) { Add-Branch $Branch (\"$root\\projects\\\" + $Branch.Substring(2).Replace('/', '\\')) $true } else { Read-All }", "branches");
const copy = join(home, "copy.ps1");
writeFileSync(copy, script);
const run = (file, ...args) => { const at = performance.now(); const out = execFileSync(POWERSHELL, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", file, ...args], { encoding: "utf8" }); return [Math.round(performance.now() - at), out]; };
const empty = join(home, "empty.ps1");
writeFileSync(empty, "exit 0");
console.log("empty", [1, 2, 3, 4].map(() => run(empty)[0]).join(" "));
const front = ["-UserHome", home, "-Foreground", String(claude.pid), "-Terminal", String(pid)];
const [, out] = run(copy, ...front);
const stamps = new Map(out.split("\n").filter((line) => line.startsWith("F ")).map((line) => line.split(" ").slice(1)).map(([stamp, path]) => [path, stamp]));
const known = `./C--w/${S}/subagents/|` + Array.from({ length: 300 }, (_, i) => `+a${i + 1}*${stamps.get(`./C--w/${S}/subagents/agent-a${i + 1}.jsonl`)}*${stamps.get(`./C--w/${S}/subagents/agent-a${i + 1}.meta.json`)}`).join("|");
for (const [name, args] of [["first", front], ["same", [...front, "-Known", known]], ["same, no branches", [...front, "-Known", known.replaceAll("+", "")]], ["shell", [...front.slice(0, 2), "-Terminal", String(pid)]]]) for (let i = 0; i < 3; i++) {
  const [ms, text] = run(copy, ...args);
  console.log(name, ms, text.split("\n").filter((line) => line.startsWith("X ")).map((line) => line.slice(2)).join(", "));
}
// What becomes of half a surrogate pair.
const at = script.indexOf("$special = "), piece = script.slice(at, script.indexOf("# Fields that never need escapes."));
writeFileSync(copy, `${piece}
$null = [Reflection.Assembly]::Load('System.Web.Extensions, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35')
$json = [Web.Script.Serialization.JavaScriptSerializer]::new()
$v = $json.DeserializeObject('{"a":"x \\ud83d"}')['a']
"$($v.Length) $([int]$v[$v.Length - 1]) $($special.IsMatch($v)) $(Format-Text $v)"
$v = 'x ' + [char]0xd83d
"$($v.Length) $([int]$v[$v.Length - 1]) $($special.IsMatch($v)) $(Format-Text $v)"`);
console.log(run(copy)[1]);
stop();
