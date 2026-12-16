// The installer in a temporary Herdr folder, with a stand-in for the herdr-app command that only notes what it's asked.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test, { afterEach, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import { keyFor } from "../scripts/keys.mjs";

const WINDOWS = process.platform === "win32", REPO = fileURLToPath(new URL("..", import.meta.url));
const KEY = keyFor(process.platform), OTHER = KEY === "cmd-shift-a" ? "ctrl-shift-a" : "cmd-shift-a", ACTION = "mod.open:subagents";
let folder, home, env;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "subagents-install-"));
  home = join(folder, "herdr app ñ");
  const bin = join(folder, "bin"), asked = join(folder, "asked.txt");
  for (const path of [join(home, "mods"), bin]) mkdirSync(path, { recursive: true });
  writeFileSync(asked, "");
  const path = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH");
  env = { ...process.env, HERDR_APP_HOME: home, ASKED: asked, [path]: `${bin}${delimiter}${process.env[path]}` };
  if (WINDOWS) { // As there, it must be an .exe: Node itself, which ends before it runs anything.
    copyFileSync(process.execPath, join(bin, "herdr-app.exe"));
    const stand = join(folder, "stand-in.cjs");
    writeFileSync(stand, `if (/herdr-app\\.exe$/i.test(process.execPath)) { require("fs").appendFileSync(process.env.ASKED, process.argv[1].replace(/.*[\\\\/]/, "") + "\\n"); process.exit(0); }`);
    env.NODE_OPTIONS = `--require "${stand.replaceAll("\\", "/")}"`;
  } else {
    writeFileSync(join(bin, "herdr-app"), '#!/bin/sh\necho "$1" >> "$ASKED"\n');
    chmodSync(join(bin, "herdr-app"), 0o755);
  }
});
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

const keys = (value) => { if (value) writeFileSync(join(home, "keys.json"), JSON.stringify(value)); return JSON.parse(readFileSync(join(home, "keys.json"), "utf8")); };
const backups = () => readdirSync(home).filter((name) => name.startsWith("keys.json.before-subagents-"));
const install = (from = REPO) => new Promise((done) => execFile(process.execPath, [join(from, "scripts/install.mjs")], { env }, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr })));

test("it copies the mod, adds only this system's key with a backup, and a second time changes nothing", async () => {
  const mine = { global: { "alt-1": "space.select:1" }, terminal: { "ctrl-left": "send:\u001bb" }, "mod:x": { "ctrl-s": { command: "x.save", args: {} } } };
  keys(mine);
  const { code, stderr } = await install();
  assert.deepEqual([code, stderr], [0, ""]);
  assert.deepEqual(readFileSync(env.ASKED, "utf8").split("\n").filter(Boolean), ["status", "check"]);
  assert.deepEqual(readdirSync(join(home, "mods/subagents")).sort(), readdirSync(join(REPO, "mods/subagents")).sort());
  assert.deepEqual(readFileSync(join(home, "mods/subagents/reader.ps1")), readFileSync(join(REPO, "mods/subagents/reader.ps1")));
  assert.deepEqual(keys(), { ...mine, global: { [KEY]: ACTION, ...mine.global } });
  assert.equal(OTHER in keys().global, false);
  assert.deepEqual(backups().map((name) => JSON.parse(readFileSync(join(home, name), "utf8"))), [mine]);
  const before = readFileSync(join(home, "keys.json"), "utf8"), again = await install();
  assert.deepEqual([again.code, readFileSync(join(home, "keys.json"), "utf8"), backups().length], [0, before, 1]);
  assert.match(again.stdout, new RegExp(`${KEY} already set`));
});

test("a key in use is left alone, and without Herdr's folder nothing is done", async () => {
  mkdirSync(join(home, "mods/subagents"));
  keys({ global: { [KEY]: "tab.new" } });
  const { code, stderr } = await install();
  assert.equal(code, 0);
  assert.match(stderr, new RegExp(`${KEY} is already bound`));
  assert.deepEqual([keys(), backups()], [{ global: { [KEY]: "tab.new" } }, []]);
  rmSync(home, { recursive: true });
  assert.notEqual((await install()).code, 0);
  assert.equal(existsSync(home), false);
});

test("real: what a browser marked as downloaded can run once it's installed, and only that file changes", { skip: !WINDOWS && "it needs Windows" }, async () => {
  keys({ global: {} });
  const copy = join(folder, "downloaded"), mark = (path) => `${path}:Zone.Identifier`, zone = "[ZoneTransfer]\r\nZoneId=3\r\n";
  for (const name of ["mods", "scripts"]) cpSync(join(REPO, name), join(copy, name), { recursive: true });
  writeFileSync(join(copy, "package.json"), '{"type":"module"}');
  for (const name of ["reader.ps1", "main.js"]) writeFileSync(mark(join(copy, "mods/subagents", name)), zone);
  const { code, stdout, stderr } = await install(copy), at = (name) => join(home, "mods/subagents", name);
  assert.deepEqual([code, stderr], [0, ""]);
  assert.equal(readFileSync(mark(at("main.js")), "utf8"), zone, "Windows copies the marks");
  assert.throws(() => readFileSync(mark(at("reader.ps1"))), { code: "ENOENT" });
  assert.match(stdout, /reader\.ps1 was marked as downloaded/);
  assert.deepEqual(readFileSync(at("reader.ps1")), readFileSync(join(REPO, "mods/subagents/reader.ps1")));
  assert.equal(readFileSync(mark(join(copy, "mods/subagents/reader.ps1")), "utf8"), zone, "the one that was downloaded stays as it was");
});

test("real: the steps of the recipe, without Node or Git", { skip: !WINDOWS && "it needs Windows" }, async () => {
  const [steps, unblock] = [...readFileSync(join(REPO, "RECIPE.md"), "utf8").matchAll(/```powershell\r?\n([^]*?)```/g)].map(([, code]) => code);
  // The same file as GitHub's, without the network: everything in one folder.
  const top = join(folder, "pack/bc-herdr-subagents-main"), user = join(folder, "it's me"), mods = join(user, ".config/herdr-app/mods"), zone = join(mods, "subagents/reader.ps1:Zone.Identifier");
  cpSync(join(REPO, "mods"), join(top, "mods"), { recursive: true });
  const tar = "C:\\Windows\\System32\\tar.exe", system = "C:\\Windows\\System32;C:\\Windows\\System32\\WindowsPowerShell\\v1.0";
  const start = (command, args, options) => new Promise((done) => execFile(command, args, options, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr })));
  assert.equal((await start(tar, ["-czf", join(folder, "repo.tar.gz"), "-C", join(folder, "pack"), "bc-herdr-subagents-main"], {})).code, 0);
  const local = steps.replace(/^curl\.exe .* -o (.*)$/m, `Copy-Item '${join(folder, "repo.tar.gz").replaceAll("'", "''")}' $1`);
  assert.notEqual(local, steps);
  const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => !["PATH", "PSMODULEPATH", "USERPROFILE"].includes(name.toUpperCase())));
  const powershell = (code) => start("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; ${code}`], { env: { ...bare, PATH: system, USERPROFILE: user } });
  mkdirSync(mods, { recursive: true });
  for (const time of ["first", "again, as an update"]) {
    assert.deepEqual(await powershell(local), { code: 0, stdout: "", stderr: "" }, time);
    assert.deepEqual([readdirSync(mods), readdirSync(join(mods, "subagents")).sort()], [["subagents"], readdirSync(join(REPO, "mods/subagents")).sort()], time);
  }
  writeFileSync(zone, "[ZoneTransfer]\r\nZoneId=3\r\n");
  assert.deepEqual(await powershell(unblock), { code: 0, stdout: "", stderr: "" });
  assert.throws(() => readFileSync(zone), { code: "ENOENT" });
});
