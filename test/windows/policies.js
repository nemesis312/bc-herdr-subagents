// Whether the reader runs with each of Windows' script policies, and what it says when it can't. This changes the
// settings of the whole PC, so it is only for GitHub, and runs on its own: the other tests would fail meanwhile.
//   node --test test/windows/policies.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Collector } from "../../mods/subagents/collect.js";
import { POWERSHELL } from "../../mods/subagents/reader-windows.js";
import { home, register, write } from "../made-up.js";
import * as system from "../system-windows.js";

assert.equal(process.env.GITHUB_ACTIONS, "true", "this is only for GitHub's machines");
system.startClaudes();

const quiet = { stdio: "ignore" };
const POLICY = "HKLM\\Software\\Policies\\Microsoft\\Windows\\PowerShell", MACHINE = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment";
const set = (key, name, type, value) => execFileSync("reg", ["add", key, "/v", name, "/t", type, "/d", value, "/f"], quiet);
const clear = (key, ...name) => { try { execFileSync("reg", ["delete", key, ...name, "/f"], quiet); } catch { /* It wasn't there. */ } };

async function see(script = system.SCRIPT) {
  write("projects/.keep", "");
  register(system.claude);
  const reader = new system.Reader({ exec: system.exec, home, script });
  return [(await new Collector({ reader }).collect("t1c")).state, reader.problem];
}

test("Windows' default: script files are refused, but this one runs", async () => {
  const env = { ...process.env, PSModulePath: "" };
  assert.equal(execFileSync(POWERSHELL, ["-NoProfile", "-Command", "Get-ExecutionPolicy"], { encoding: "utf8", env }).trim(), "Restricted");
  const refused = await system.exec(POWERSHELL, ["-NoProfile", "-NonInteractive", "-File", system.SCRIPT, "-UserHome", home], { timeout: 60000 });
  assert.deepEqual([refused.code, refused.stdout], [1, ""], "without RemoteSigned for this run");
  assert.deepEqual(await see(), ["empty", null]);
});

test("a company's policy wins, and the reader says so", async () => {
  try {
    set(POLICY, "EnableScripts", "REG_DWORD", "0");
    assert.deepEqual(await see(), ["unreadable", "forbidden"], "no scripts");
    set(POLICY, "EnableScripts", "REG_DWORD", "1");
    set(POLICY, "ExecutionPolicy", "REG_SZ", "AllSigned");
    assert.deepEqual(await see(), ["unreadable", "forbidden"], "only signed ones");
    set(POLICY, "ExecutionPolicy", "REG_SZ", "RemoteSigned");
    assert.deepEqual(await see(), ["empty", null]);
    const script = join(home, "reader.ps1");
    copyFileSync(system.SCRIPT, script);
    writeFileSync(`${script}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n");
    assert.deepEqual(await see(script), ["unreadable", "marked"]);
  } finally { clear(POLICY); }
  assert.deepEqual(await see(), ["empty", null]);
});

test("what the person chose for this PC or for themselves is respected, also when it changes", async () => {
  const OWN = "Software\\Microsoft\\PowerShell\\1\\ShellIds\\Microsoft.PowerShell", name = ["/v", "ExecutionPolicy"];
  for (const hive of ["HKCU", "HKLM"]) {
    const key = `${hive}\\${OWN}`;
    try {
      for (const [policy, expected] of [["AllSigned", "forbidden"], ["Restricted", "forbidden"], ["RemoteSigned", null], ["Unrestricted", null], ["Bypass", null]]) {
        set(key, "ExecutionPolicy", "REG_SZ", policy);
        assert.deepEqual(await see(), [expected ? "unreadable" : "empty", expected], `${hive}: ${policy}`);
      }
      // A company's choice counts more.
      set(key, "ExecutionPolicy", "REG_SZ", "AllSigned");
      set(POLICY, "EnableScripts", "REG_DWORD", "1");
      set(POLICY, "ExecutionPolicy", "REG_SZ", "RemoteSigned");
      assert.deepEqual(await see(), ["empty", null], `${hive}: the company allows it`);
      clear(POLICY);
      clear(key, ...name);
      const reader = new system.Reader({ exec: system.exec, home }), c = new Collector({ reader });
      assert.equal((await c.collect("t1c")).state, "empty");
      set(key, "ExecutionPolicy", "REG_SZ", "AllSigned");
      for (let i = 0; i < 3; i++) await c.collect("t1c");
      assert.deepEqual([(await c.collect("t1c")).state, reader.problem], ["unreadable", "forbidden"], `${hive}: with the panel open`);
      clear(key, ...name);
      assert.deepEqual([(await c.collect("t1c")).state, reader.problem], ["empty", null], `${hive}: and back`);
    } finally { clear(POLICY); clear(key, ...name); }
  }
});

test("PowerShell restricted by the company (constrained language) is forbidden too", async () => {
  try {
    set(MACHINE, "__PSLockdownPolicy", "REG_SZ", "4");
    const mode = execFileSync(POWERSHELL, ["-NoProfile", "-Command", "$ExecutionContext.SessionState.LanguageMode"], { encoding: "utf8" }).trim();
    assert.equal(mode, "ConstrainedLanguage");
    assert.deepEqual(await see(), ["unreadable", "forbidden"]);
  } finally { clear(MACHINE, "/v", "__PSLockdownPolicy"); }
});
