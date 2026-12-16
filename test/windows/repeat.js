// Temporary: how often the files of a session get the same mark, and what that does to the order in which they are read.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Collector } from "../../mods/subagents/collect.js";
import { POWERSHELL } from "../../mods/subagents/reader-windows.js";
import { claude, exec, markOf, Reader, startClaudes } from "../system-windows.js";
import { calls, home, lines, main, meta, outputs, register, said, transcript, usage } from "../made-up.js";

startClaudes();
test("how often three files made in a row have equal marks", () => {
  const at = mkdtempSync(join(tmpdir(), "marks-")), gaps = [];
  let same = 0;
  for (let n = 0; n < 5000; n++) {
    const [a, , c] = ["a", "b", "c"].map((name) => { const path = join(at, `${name}${n}`); writeFileSync(path, "x"); return BigInt(markOf(path)); });
    if (a === c) same++; else gaps.push(Number(c - a));
  }
  gaps.sort((a, b) => a - b);
  console.log(`DIAG marks: first and third equal ${same} of 5000; gaps in 100 ns: min ${gaps[0]}, median ${gaps[2500]}, max ${gaps.at(-1)}`);
  rmSync(at, { recursive: true, force: true });
});

const set = (path, ticks) => execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "[IO.File]::SetCreationTimeUtc($env:AT, [DateTime]::new([long]$env:TICKS, 'Utc'))"], { env: { ...process.env, AT: path, TICKS: `${ticks}` } });
const count = {};
for (const [kind, times] of [["as it is", Number(process.env.TIMES ?? 250)], ["forced equal", 20], ["forced different", 20]]) {
  for (let n = 0; n < times; n++) test(`${kind} ${n}`, async () => {
    register(claude);
    const big = main(lines(said("msg_1", 1, usage(1)), said("msg_2", 1, usage(1))));
    meta("a1");
    const put = (output) => transcript("a1", lines(said("msg_3", 1, usage(output)))), small = put(2);
    if (kind !== "as it is") { const ticks = 639000000000000000n; set(big, ticks); set(small, kind === "forced equal" ? ticks : ticks + 1n); }
    const equal = markOf(big) === markOf(small);
    const codes = [], args = [];
    const run = async (command, given, options) => {
      const result = await exec(command, given.map((arg, i) => (given[i - 1] === "-Budget" ? "1" : arg)), options);
      if (given.includes("-File")) { codes.push(result.code); args.push(given.slice(given.indexOf("-Budget") + 2).join(" ")); }
      return result;
    };
    const c = new Collector({ reader: new Reader({ exec: run, home }) });
    const first = (await c.collect("t1c")).state;
    put(30);
    const second = (await c.collect("t1c")).state;
    const key = `${kind}; equal marks: ${equal}; ${first}, ${second}`;
    count[key] = (count[key] ?? 0) + 1;
    if (second !== "ok" && count[key] <= 3) console.log(`DIAG ${key}; codes ${codes}; marks ${markOf(big)} ${markOf(small)}; args ${args.at(-1)}; read ${JSON.stringify(calls)}\n${outputs.at(-1).replace(/^S.*\n/gm, "")}`);
  });
}
test("sum", () => { for (const [key, n] of Object.entries(count)) console.log(`DIAG sum: ${key}: ${n}`); });
