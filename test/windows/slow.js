// Temporary: whether the tests about speed fail with a slow script.
import { execFile, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { SCRIPT } from "../system-windows.js";

const good = readFileSync(SCRIPT, "utf8").replaceAll("\r\n", "\n");
const change = (from, to) => { if (good.split(from).length !== 2) throw new Error(from); return good.replace(from, () => to); };
const allowed = "  $local = (Resolve-Local $path).path\n";
const versions = {
  "copies the line for each image": [change("      $next = $at + 8\n", "      $next = $at + 8; $null = $line.Substring($at)\n"), "very many images", "prompts"],
  "asks the network": [change(allowed, `  $null = [IO.Directory]::Exists($path)\n${allowed}`), "can't send the user|no link in a repo", "reader-windows"],
};
const once = (pattern, file) => new Promise((done) => execFile(process.execPath, ["--test", "--test-reporter=tap", `--test-name-pattern=${pattern}`, `test/${file}.test.js`], { maxBuffer: 64 << 20 }, (_error, stdout) => done(stdout.split("\n").filter((line) => /^(not )?ok|error: |duration_ms: /.test(line)).map((line) => line.trim()).join(" | "))));
try {
  for (const [name, [script, pattern, file]] of Object.entries(versions)) for (const busy of [Number(process.argv[2])]) {
    writeFileSync(SCRIPT, script);
    const load = Array.from({ length: busy }, () => spawn(process.execPath, ["-e", "for (;;) {}"], { stdio: "ignore" }));
    console.log(`DIAG ${name}, ${busy} busy programs: ${await once(pattern, file)}`);
    for (const child of load) child.kill();
  }
} finally { writeFileSync(SCRIPT, good); }
