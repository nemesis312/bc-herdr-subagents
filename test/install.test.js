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

const blocks = (file) => [...readFileSync(join(REPO, file), "utf8").matchAll(/```powershell\r?\n([^]*?)```/g)].map(([, code]) => code.replaceAll("\r", ""));

test("the README has the recipe's steps for Windows, letter by letter", () => {
  const steps = blocks("RECIPE.md"), readme = blocks("README.md");
  assert.equal(steps.length, 3);
  for (const step of steps) assert.ok(readme.includes(step), step);
});

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
// Names like that of the download's folder, which someone may have given to a folder of their own.
const SIMILAR = ["old", "main", ID.slice(0, -1), `${ID}0`, `${ID}-mine`, `my-${ID}`, ID.replace("0f", "0g"), ID.replaceAll("-", ""), ""].map((end) => `bc-herdr-subagents-${end}`);

test("the step that deletes the download takes only a folder with a whole ID", () => {
  const [, pattern] = /GetFileName\("\$repo"\) -notmatch '([^']+)'/.exec(blocks("RECIPE.md")[1]) ?? [];
  assert.ok(pattern, "it compares the name with a pattern");
  assert.match(`bc-herdr-subagents-${ID}`, new RegExp(pattern));
  for (const name of [...SIMILAR, `x-bc-herdr-subagents-${ID}`]) assert.doesNotMatch(name, new RegExp(pattern));
});

test("real: the steps of the recipe, without Node or Git", { skip: !WINDOWS && "it needs Windows" }, async () => {
  const [download, copy, unblock] = blocks("RECIPE.md");
  // The same file as GitHub's, without the network: everything in one folder. Only its address is changed in the steps.
  const packed = join(folder, "repo.tar.gz"), temp = join(folder, "temp"), top = join(folder, "pack/bc-herdr-subagents-main"), user = join(folder, "it's me"), mods = join(user, ".config/herdr-app/mods"), zone = join(mods, "subagents/reader.ps1:Zone.Identifier");
  cpSync(join(REPO, "mods"), join(top, "mods"), { recursive: true });
  const tar = "C:\\Windows\\System32\\tar.exe", system = "C:\\Windows\\System32;C:\\Windows\\System32\\WindowsPowerShell\\v1.0";
  const start = (command, args, options) => new Promise((done) => execFile(command, args, options, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr })));
  assert.equal((await start(tar, ["-czf", packed, "-C", join(folder, "pack"), "bc-herdr-subagents-main"], {})).code, 0);
  const from = (path) => {
    const local = download.replace(/"https:\/\/github\.com\/[^"]+"/, `"file:///${path.replaceAll("\\", "/")}"`);
    assert.notEqual(local, download);
    return local;
  };
  const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => !["PATH", "PSMODULEPATH", "USERPROFILE", "TEMP", "TMP"].includes(name.toUpperCase())));
  const powershell = (code) => start("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", code], { env: { ...bare, PATH: system, USERPROFILE: user, TEMP: temp, TMP: temp } });
  const given = (path) => `$repo = '${path.replaceAll("'", "''")}'\n`;
  for (const path of [mods, temp]) mkdirSync(path, { recursive: true });

  // Without a whole download the first step stops, and then the second one does, also if $repo was set before.
  writeFileSync(join(folder, "damaged.tar.gz"), readFileSync(packed).subarray(0, 2000));
  for (const name of ["missing.tar.gz", "damaged.tar.gz"]) {
    assert.notEqual((await powershell(from(join(folder, name)))).code, 0, name);
    const { code, stdout, stderr } = await powershell(`${given(join(temp, "bc-herdr-subagents-old"))}try {\n${from(join(folder, name))}} catch { "stopped" }\n${copy}`);
    assert.deepEqual([code, stdout, readdirSync(mods)], [1, "stopped\r\n", []], name);
    assert.match(stderr, /Download it first/, name);
  }

  // Each in a window of its own: the first only downloads, to a new folder each time, and the second must be told which.
  const { stdout: one } = await powershell(from(packed)), { code, stdout: two, stderr } = await powershell(from(packed));
  assert.deepEqual([code, stderr], [0, ""]);
  for (const path of [one, two]) assert.match(path, /^[^\r\n]+\\bc-herdr-subagents-[0-9a-f-]{36}\r\n$/);
  assert.notEqual(one, two);
  const all = readdirSync(join(REPO, "mods/subagents")).sort();
  assert.deepEqual([readdirSync(mods), readdirSync(join(two.trim(), "mods/subagents")).sort()], [[], all]);
  assert.equal((await powershell(copy)).code, 1);
  assert.equal((await powershell(given(join(folder, "pack")) + copy)).code, 1, "a folder that the first step didn't make");
  assert.deepEqual([readdirSync(mods), existsSync(top)], [[], true]);
  for (const name of SIMILAR) { // Each is a whole download but for its name.
    const similar = join(folder, "similar", name);
    cpSync(two.trim(), similar, { recursive: true });
    const { code, stderr } = await powershell(given(similar) + copy);
    assert.equal(code, 1, name);
    assert.match(stderr, /Download it first/, name);
    assert.deepEqual([readdirSync(mods), readdirSync(join(similar, "mods/subagents")).sort()], [[], all], `${name} is left alone`);
  }
  assert.deepEqual(await powershell(given(two.trim()) + copy), { code: 0, stdout: "", stderr: "" });
  assert.deepEqual([readdirSync(join(mods, "subagents")).sort(), existsSync(one.trim()), existsSync(two.trim())], [all, true, false]);

  // Both in the same window, as an update.
  writeFileSync(join(mods, "subagents/reader.ps1"), "old");
  const before = readdirSync(temp), update = await powershell(`${from(packed)}\n${copy}`);
  assert.deepEqual([update.code, update.stderr, readdirSync(temp)], [0, "", before]);
  assert.deepEqual([readdirSync(mods), readdirSync(join(mods, "subagents")).sort()], [["subagents"], all]);
  assert.deepEqual(readFileSync(join(mods, "subagents/reader.ps1")), readFileSync(join(REPO, "mods/subagents/reader.ps1")));

  writeFileSync(zone, "[ZoneTransfer]\r\nZoneId=3\r\n");
  assert.deepEqual(await powershell(unblock), { code: 0, stdout: "", stderr: "" });
  assert.throws(() => readFileSync(zone), { code: "ENOENT" });
});
