// What the tests need from the system, for the macOS reader: processes that stand for Claude, and the real scripts run
// with sh. Linux has enough of the same tools for CI. A reader for another system needs a file with the same exports.
import { execFile, spawn } from "node:child_process";
import { chmodSync } from "node:fs";
import { basename } from "node:path";
import { after, before } from "node:test";
import { parseList } from "../mods/subagents/collect.js";
import { MacReader } from "../mods/subagents/reader-mac.js";
import { BRANCH, LIST, PROMPTS, READ } from "../mods/subagents/script.js";
import { SECRET, calls, home, lookups, outputs } from "./made-up.js";

export const Reader = MacReader;

// Claude's stand-ins. macOS hides the environment of its own programs from ps, but not node's.
export let claude, print, other;
const fakeClaude = (terminal, ...args) => spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", ...args], {
  env: { A_TOKEN: SECRET, HC_TERMINAL_ID: terminal, MY_HC_TERMINAL_ID: "t77", Z_TOKEN: `two words HC_TERMINAL_ID=t88 ${SECRET}` }, stdio: "ignore",
});
/** For a test file that needs them: `claude` and `print` in terminal t1c, and `other` in t2. Says when they are `ready`. */
export function startClaudes(ready = () => {}) {
  before(async () => {
    [claude, print, other] = [fakeClaude("t1c"), fakeClaude("t1c"), fakeClaude("t2", "HC_TERMINAL_ID=t1c", "say HC_TERMINAL_ID=t1c please")];
    await Promise.all([claude, print, other].map((child) => new Promise((done) => child.once("spawn", done))));
    ready();
  });
  after(() => [claude, print, other].forEach((child) => child.kill()));
}

/** Like Herdr's exec(), and remembers what ran. `env` is only for tests of this reader. */
export function exec(command, args, { timeout, env = process.env }) {
  const result = new Promise((done) => execFile(command, args, { timeout, env }, (error, stdout, stderr) => {
    outputs.push(stdout + stderr);
    done({ code: error ? error.code ?? 1 : 0, stdout, stderr });
  }));
  if (args[1] === BRANCH) lookups.push(result);
  else calls.push(args[1] === LIST ? "list" : args[1] === READ ? args.slice(4) : args[1] === PROMPTS ? "messages" : "unknown");
  return result;
}
/** An exec() that only gets the reader's runs. This reader does nothing else. */
export const onlyRuns = (exec) => exec;
/** An exec() for which a session is found but its files can't be listed, which calls `broke()` each time. Here the session
 *  is known after one run, and another lists its files. */
export const cantList = (session, broke) => (command, args, options) => {
  if (args[1] !== LIST || args[5] !== session) return exec(command, args, options);
  broke();
  return Promise.reject(new Error("timeout"));
};
/** What the lines call a project's folder. */
export const folderName = basename;
/** How many runs two refreshes of a session with one agent take, at least. */
export const TWO_REFRESHES = 5;

const sh = (script, ...args) => exec("/bin/sh", ["-c", script, "subagents", home, ...args], { timeout: 5000 }).then(({ stdout }) => stdout);
/** Every line about a session, with all its transcripts read. */
export async function linesOf(terminal, session) {
  const list = await sh(LIST, terminal, session);
  return list + await sh(READ, ...[...parseList(list).transcripts.values()].map((file) => file.path));
}

/** The branch lookup of one transcript, with its exit code. */
export const lookUp = (home, path, env = process.env) => new Promise((done) => execFile("/bin/sh", ["-c", BRANCH, "subagents", home, path], { timeout: 5000, env }, (error, stdout, stderr) =>
  done({ code: error ? error.code : 0, stdout, stderr })));

/** Makes a file or folder impossible to read, and undoes it. */
export const lock = (path) => chmodSync(path, 0), unlock = (path) => chmodSync(path, 0o755);
export const CANT_LOCK = process.getuid?.() === 0 && "root can read everything";

/** The hardest names a file and a folder can have here. */
export const HARD_FILE = { path: '/Users/me/my app/a "b" \\ ñ.md', name: 'a "b" \\ ñ.md' };
export const NAMES = ["my app", `it's "q"`, "a\\b\\", "\\n", "ñandú é", "$(touch x) `id` *", "-n", " x "];
