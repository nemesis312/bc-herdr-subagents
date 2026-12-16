// Temporary: whether the tests about speed still fail with a script that is slow, on a quiet and on a busy PC.
import { execFile, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { SCRIPT } from "../system-windows.js";

const good = readFileSync(SCRIPT, "utf8").replaceAll("\r\n", "\n");
const change = (from, to) => { if (good.split(from).length !== 2) throw new Error(from); return good.replace(from, () => to); };
const parse = "        try { $row = $json.DeserializeObject($utf8.GetString($latin.GetBytes($line))) } catch { continue }", pick = "    try { $row = $json.DeserializeObject($line.Replace(", allowed = "  $local = (Resolve-Local $path).path\n";
const versions = {
  "reads each line 10 times": [change(parse, `        for ($k = 0; $k -lt 9; $k++) { try { $null = $json.DeserializeObject($utf8.GetString($latin.GetBytes($line))) } catch { } }\n${parse}`), "huge lines are read in full|long runs of numbers", "collect"],
  "picks each line 10 times": [change(pick, `    for ($k = 0; $k -lt 9; $k++) { try { $null = $json.DeserializeObject($line) } catch { } }\n${pick}`), "huge lines are read soon|very many images", "prompts"],
  "asks the network": [change(allowed, `  $null = [IO.Directory]::Exists($path)\n${allowed}`), "can't send the user", "reader-windows"],
};
const once = (pattern, file) => new Promise((done) => execFile(process.execPath, ["--test", "--test-reporter=tap", `--test-name-pattern=${pattern}`, `test/${file}.test.js`], { maxBuffer: 64 << 20 }, (_error, stdout) => done(stdout.split("\n").filter((line) => /^(not )?ok|error: /.test(line)).map((line) => line.trim()).join(" | "))));
try {
  for (const [name, [script, pattern, file]] of Object.entries(versions)) for (const busy of [0, availableParallelism()]) {
    writeFileSync(SCRIPT, script);
    const load = Array.from({ length: busy }, () => spawn(process.execPath, ["-e", "for (;;) {}"], { stdio: "ignore" }));
    for (let n = 0; n < 2; n++) console.log(`DIAG ${name}, ${busy} busy programs: ${await once(pattern, file)}`);
    for (const child of load) child.kill();
  }
} finally { writeFileSync(SCRIPT, good); }

// The test that failed on GitHub, when the first start of PowerShell takes 8.6 s more: with the panel's limits, as it was, and as it is.
const SYSTEM = SCRIPT.replace(/mods\\subagents\\reader\.ps1$/, "test\\system-windows.js"), system = readFileSync(SYSTEM, "utf8").replaceAll("\r\n", "\n");
const swap = (text, from, to) => { if (text.split(from).length !== 2) throw new Error(from); return text.replace(from, () => to); };
const slow = swap(system, "  const args = inHome(home, given);\n", "  if (given.at(-1) === WHY) given = [...given.slice(0, -1), `[Threading.Thread]::Sleep(8600); ${WHY}`];\n  const args = inHome(home, given);\n");
try {
  for (const [name, text] of [["with the panel's limits", swap(slow, "limits = false", "limits = true")], ["as it is", slow]]) {
    writeFileSync(SYSTEM, text);
    for (let n = 0; n < 3; n++) console.log(`DIAG a slow first start, ${name}: ${await once("a session with a nested subagent", "collect")}`);
  }
} finally { writeFileSync(SYSTEM, system); }
