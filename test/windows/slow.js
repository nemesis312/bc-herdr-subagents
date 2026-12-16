// Temporary: how long Windows waits for an address that nobody has, and whether the tests about speed fail with a slow script.
import { execFile, execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { POWERSHELL } from "../../mods/subagents/reader-windows.js";
import { SCRIPT } from "../system-windows.js";

const waits = `foreach ($path in '\\\\192.0.2.1\\share\\x', '\\\\192.0.2.1\\share\\x', '\\\\192.0.2.1\\share\\y', '\\\\192.0.2.2\\share\\x', '\\\\192.0.2.3\\share\\x', '\\\\192.0.2.2\\share\\x', '\\\\.\\pipe\\x') { $clock = [Diagnostics.Stopwatch]::StartNew(); $null = [IO.Directory]::Exists($path); "DIAG $path $($clock.ElapsedMilliseconds) ms" }`;
if (process.argv[2] === "waits") { for (let n = 0; n < 2; n++) console.log(execFileSync(POWERSHELL, ["-NoProfile", "-Command", waits], { encoding: "utf8" })); process.exit(); }

const good = readFileSync(SCRIPT, "utf8").replaceAll("\r\n", "\n");
const change = (from, to) => { if (good.split(from).length !== 2) throw new Error(from); return good.replace(from, () => to); };
const parse = "        try { $row = $json.DeserializeObject($utf8.GetString($latin.GetBytes($line))) } catch { continue }", pick = "    try { $row = $json.DeserializeObject($line.Replace(", allowed = "  $local = (Resolve-Local $path).path\n";
const versions = {
  "reads each line 40 times": [change(parse, `        for ($k = 0; $k -lt 39; $k++) { try { $null = $json.DeserializeObject($utf8.GetString($latin.GetBytes($line))) } catch { } }\n${parse}`), "huge lines are read in full|long runs of numbers", "collect"],
  "picks each line 40 times": [change(pick, `    for ($k = 0; $k -lt 39; $k++) { try { $null = $json.DeserializeObject($line) } catch { } }\n${pick}`), "huge lines are read soon|very many images", "prompts"],
  "asks the network": [change(allowed, `  $null = [IO.Directory]::Exists($path)\n${allowed}`), "can't send the user|no link in a repo", "reader-windows"],
};
const once = (pattern, file) => new Promise((done) => execFile(process.execPath, ["--test", "--test-reporter=tap", `--test-name-pattern=${pattern}`, `test/${file}.test.js`], { maxBuffer: 64 << 20 }, (_error, stdout) => done(stdout.split("\n").filter((line) => /^(not )?ok|error: |duration_ms: /.test(line)).map((line) => line.trim()).join(" | "))));
try {
  for (const [name, [script, pattern, file]] of Object.entries(versions)) for (const busy of [0, availableParallelism()]) {
    writeFileSync(SCRIPT, script);
    const load = Array.from({ length: busy }, () => spawn(process.execPath, ["-e", "for (;;) {}"], { stdio: "ignore" }));
    console.log(`DIAG ${name}, ${busy} busy programs: ${await once(pattern, file)}`);
    for (const child of load) child.kill();
  }
} finally { writeFileSync(SCRIPT, good); }
