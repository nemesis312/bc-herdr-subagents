// Temporary: repeats the test of huge lines, on a quiet and on a busy PC, with the script as it is and with slow ones.
import { execFile, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { SCRIPT } from "../system-windows.js";

const good = readFileSync(SCRIPT, "utf8").replaceAll("\r\n", "\n"), from = "      $text = $latin.GetString($bytes, 0, $count)\n";
if (good.split(from).length !== 2) throw new Error("not found");
const versions = {
  "as it is": [good, 15],
  "goes over each character": [good.replace(from, () => `${from}      foreach ($each in $text.ToCharArray()) { if ($each -eq 'x') { $null = 1 } }\n`), 4],
  "reads each line 5 times": [good.replace("        $row = ConvertFrom-Object $utf8", "        for ($k = 0; $k -lt 4; $k++) { $null = ConvertFrom-Object $utf8.GetString($latin.GetBytes($text.Substring($start, $stop - $start))) }\n        $row = ConvertFrom-Object $utf8"), 4],
};
const once = () => new Promise((done) => execFile(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern=huge lines", "test/branches.test.js"], (error, stdout) => done([!error, /error: '?(.*?)'?$/m.exec(stdout)?.[1]])));
try {
  for (const [name, [script, times]] of Object.entries(versions)) for (const busy of [0, availableParallelism(), 2 * availableParallelism()]) {
    if (name !== "as it is" && script === good) throw new Error(name);
    writeFileSync(SCRIPT, script);
    const load = Array.from({ length: busy }, () => spawn(process.execPath, ["-e", "for (;;) {}"], { stdio: "ignore" }));
    let passed = 0; const errors = [];
    for (let n = 0; n < times; n++) { const [ok, error] = await once(); if (ok) passed++; else errors.push(error); }
    for (const child of load) child.kill();
    console.log(`DIAG ${name}, ${busy} busy programs: passed ${passed} of ${times} ${[...new Set(errors)].slice(0, 2).join(" | ")}`);
  }
} finally { writeFileSync(SCRIPT, good); }
