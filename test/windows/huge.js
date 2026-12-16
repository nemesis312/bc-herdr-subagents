// Temporary: where the time of a branch lookup with huge lines goes. PowerShell's start and the script are timed apart.
import { execFile } from "node:child_process";
import { spawn } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { POWERSHELL } from "../../mods/subagents/reader-windows.js";
import { SCRIPT, markOf } from "../system-windows.js";

const home = mkdtempSync(join(tmpdir(), "huge-")), NEW = "11111111-1111-4111-8111-111111111111";
const line = (entry) => JSON.stringify(entry) + "\n", cwd = join(home, "repo");
mkdirSync(join(cwd, ".git"), { recursive: true });
writeFileSync(join(cwd, ".git/HEAD"), "ref: refs/heads/main\n");
for (const path of ["sessions", "projects/-p"]) mkdirSync(join(home, ".claude", path), { recursive: true });
writeFileSync(join(home, `.claude/sessions/${process.pid}.json`), JSON.stringify({ sessionId: NEW, startedAt: Date.parse("2099-01-01"), entrypoint: "cli" }));
const CODE = '  "key": "va\\\\lue",\n\tconst x = {"a": [1]};\n';
const cases = {
  small: [line({ cwd })],
  code: [line({ message: { content: CODE.repeat(2e6 / CODE.length) }, cwd })],
  cut: [line({ text: "{ a [b] ".repeat(4e5), cwd: home }), line({ cwd }), line({ text: "x".repeat(2e6) })],
  numbers: [line({ data: Array(5e5).fill(1), cwd })],
  backslashes: [line({ text: "\\".repeat(5e5), cwd })],
};
// The same script, which also says when it started, how long it ran, and how long it looked for the folder.
let text = readFileSync(SCRIPT, "utf8");
const put = (from, to) => { if (text.split(from).length !== 2) throw new Error(from); text = text.replace(from, () => to); };
put("$clock = [Diagnostics.Stopwatch]::StartNew()", "$clock = [Diagnostics.Stopwatch]::StartNew(); $before = ([DateTime]::Now - [Diagnostics.Process]::GetCurrentProcess().StartTime).TotalMilliseconds; $finding = 0");
put("  try { $folder = Find-Folder $full } catch { $folder = $null }", "  $a = $clock.ElapsedMilliseconds; try { $folder = Find-Folder $full } catch { $folder = $null }; $script:finding = $clock.ElapsedMilliseconds - $a");
put("\nexit 0", "\n[Console]::Error.Write(\"$([int]$before) $($clock.ElapsedMilliseconds) $finding\")\nexit 0");
const copy = join(home, "timed.ps1");
writeFileSync(copy, text);

const main = join(home, `.claude/projects/-p/${NEW}.jsonl`);
const once = () => new Promise((done) => {
  const started = performance.now();
  execFile(POWERSHELL, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", copy, "-UserHome", home, "-Foreground", process.pid, "-Branch", markOf(main)], (error, stdout, stderr) => {
    if (!stdout.includes("\tmain")) throw new Error("no branch");
    done([performance.now() - started, ...stderr.split(" ").map(Number)]);
  });
});
for (const busy of [0, availableParallelism(), 3 * availableParallelism()]) {
  const load = Array.from({ length: busy }, () => spawn(process.execPath, ["-e", "for (;;) {}"], { stdio: "ignore" }));
  const took = Object.fromEntries(Object.keys(cases).map((name) => [name, []]));
  for (let n = 0; n < 25; n++) for (const [name, content] of Object.entries(cases)) { writeFileSync(main, content.join("")); took[name].push(await once()); }
  for (const child of load) child.kill();
  for (const [name, rows] of Object.entries(took)) {
    const of = (i) => { const all = rows.map((row) => Math.round(row[i])).sort((a, b) => a - b); return `${all[0]}/${all[12]}/${all.at(-1)}`; };
    console.log(`DIAG busy ${busy} ${name}: total ${of(0)}, before the script ${of(1)}, script ${of(2)}, finding the folder ${of(3)} (min/median/max ms)`);
  }
}
rmSync(home, { recursive: true, force: true });
