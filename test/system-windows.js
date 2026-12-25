// What the tests need from the system, for the Windows reader: processes that stand for Claude and its terminals, and the
// real reader.ps1 run by the system's PowerShell 5.1. The exports are those of system-mac.js.
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { linkSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { POWERSHELL, WHY, WindowsReader } from "../mods/subagents/reader-windows.js";
import { NEW, SECRET, START, calls, home, lookups, outputs } from "./made-up.js";

export const SCRIPT = fileURLToPath(new URL("../mods/subagents/reader.ps1", import.meta.url));

// Each terminal is a process that starts its Claudes, as Herdr's is. Their environment and arguments have what may never
// come out.
export let claude, print, other;
let terminals = {};
const STAY = "setInterval(() => {}, 1000)";
const TERMINAL = `const { spawn } = require("node:child_process");
const children = Array.from({ length: Number(process.argv[1]) }, () => spawn(process.execPath, ["-e", ${JSON.stringify(STAY)}, "HC_TERMINAL_ID=t1c", process.env.A_TOKEN], { stdio: "ignore" }));
console.log(JSON.stringify(children.map(({ pid }) => pid))); ${STAY};`;
/** A process with that many children: `{ pid, children, stop }`. */
export async function startTerminal(count) {
  const child = spawn(process.execPath, ["-e", TERMINAL, count], { env: { ...process.env, A_TOKEN: SECRET, HC_TERMINAL_ID: "t77" }, stdio: ["ignore", "pipe", "ignore"] });
  const [text] = await once(child.stdout, "data");
  const stop = () => { try { execFileSync("taskkill", ["/T", "/F", "/PID", child.pid], { stdio: "ignore" }); } catch { /* It had ended. */ } };
  return { pid: child.pid, children: JSON.parse(text).map((pid) => ({ pid })), stop };
}
/** A terminal with a second shell inside its own, and a Claude in that one. */
export async function startShell() {
  const code = `const { spawn } = require("node:child_process");
spawn(process.execPath, ["-e", ${JSON.stringify(TERMINAL)}, "1"], { stdio: ["ignore", "pipe", "ignore"] }).once("spawn", function () { const shell = this.pid; this.stdout.once("data", (text) => console.log(JSON.stringify([shell, ...JSON.parse(text)]))); });
${STAY}`;
  const child = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "ignore"] });
  const [text] = await once(child.stdout, "data"), [shell, inner] = JSON.parse(text);
  return { pid: child.pid, shell, claude: { pid: inner }, stop: () => { try { execFileSync("taskkill", ["/T", "/F", "/PID", child.pid], { stdio: "ignore" }); } catch { /* It had ended. */ } } };
}
/** For a test file that needs them: `claude` and `print` in terminal t1c, and `other` in t2. Says when they are `ready`. */
export function startClaudes(ready = () => {}) {
  before(async () => {
    const [one, two] = await Promise.all([startTerminal(2), startTerminal(1)]);
    terminals = { t1c: one, t2: two };
    [claude, print] = one.children;
    [other] = two.children;
    ready();
  });
  after(() => Object.values(terminals).forEach(({ stop }) => stop()));
}
/** What Herdr says about a terminal, with Claude in front. */
export const pids = (terminal) => ({ foreground: { t1c: claude, t2: other }[terminal]?.pid, own: terminals[terminal]?.pid });

/** What the script calls a file or folder: the last 10 digits of its creation time, in tenths of a microsecond since the year 1. */
export const markOf = (path) => `${(statSync(path, { bigint: true }).birthtimeNs / 100n + 621355968000000000n) % 10000000000n}`;
/** What the lines call a project's folder. */
export const folderName = markOf;
/** Puts the names of the project folders back in the lines, where the script only says their marks. */
function named(home, text) {
  if (!home) return text; // speed.js and log.js have their own.
  const projects = join(home, ".claude/projects");
  let folders = [];
  try { folders = readdirSync(projects); } catch { /* A test took them away. */ }
  const count = {}; // Those made at the same moment have a number after it, in the order of their names.
  return folders.sort().reduce((all, name) => {
    const mark = markOf(join(projects, name)), n = (count[mark] = (count[mark] ?? 0) + 1);
    return all.replaceAll(`./${mark}${n > 1 ? `-${n}` : ""}/`, `./${name}/`);
  }, text);
}

/** The script looks in the user's own folder unless it's told otherwise, which only tests do. */
const inHome = (home, args) => (home && args.includes("-File") && !args.includes("-UserHome") ? [...args, "-UserHome", home] : args);
const PATIENT_MS = 120000;
/** The panel gives the reader 9.5 s, and a PC that is busy or was just started can need most of that to start PowerShell.
 *  Then "loading" is the right answer. So that no result here depends on how fast the PC is, the reader has far more time,
 *  unless a test is about the limits: `limits` is true for all of them, or "branches" for only that of a branch's own run. */
export class Reader extends WindowsReader {
  constructor({ home, exec, limits = false, ...options }) {
    super({ script: SCRIPT, pids, exec: (command, args, options) => exec(command, inHome(home, args), options), ...options });
    this.limits = limits;
    if (!limits) this.branches.apart.limit = PATIENT_MS;
  }

  refresh(terminal, options, second) {
    return super.refresh(terminal, this.limits === true ? options : { ...options, timeLeft: () => PATIENT_MS }, second);
  }
}

/** Like Herdr's exec(), and remembers what ran. `env` is only for tests of this reader. */
export function exec(command, given, { timeout, cwd, env = process.env }) {
  const args = inHome(home, given);
  const result = new Promise((done) => execFile(command, args, { timeout, cwd, env, windowsHide: true, maxBuffer: 8 << 20 }, (error, stdout, stderr) => {
    // PowerShell's own errors have paths. The reader must drop them, and its script must never cause one.
    outputs.push(args.at(-1) === WHY ? stdout : stdout + stderr);
    if (args.includes("-File") && !args.includes("-Branch")) {
      calls.push("list");
      if (args.includes("-Prompts")) calls.push("messages");
      const read = named(home, stdout).split("\n").filter((line) => /^[TE]\t/.test(line)).map((line) => line.split("\t")[1]);
      if (read.length) calls.push(read);
    }
    done({ code: error ? error.code ?? 1 : 0, stdout, stderr });
  }));
  if (args.includes("-Branch")) lookups.push(result);
  return result;
}
/** An exec() that only gets the reader's runs: not its question, before the first one, of whether it may run. */
export const onlyRuns = (exec) => (command, args, options) => (args.at(-1) === WHY ? Promise.resolve({ code: 0, stdout: "failed\r\n", stderr: "" }) : exec(command, args, options));
/** An exec() for which a session is found but its files can't be listed, which calls `broke()` each time. Here one run does
 *  both, so it loses the lines about the files. */
export const cantList = (session, broke) => async (command, args, options) => {
  const result = await exec(command, args, options), lines = result.stdout.split("\n"), kept = lines.filter((line) => line.startsWith("S\t") || !line.includes(session));
  if (kept.length === lines.length) return result;
  broke();
  return { ...result, stdout: kept.join("\n") };
};
/** How many runs two refreshes of a session with one agent take, at least. */
export const TWO_REFRESHES = 2;

/** Runs the script, and gives its exit code and all it printed. It has all the time it needs, unless `args` says otherwise. */
export const run = (home, ...args) => new Promise((done) => execFile(POWERSHELL, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", SCRIPT, "-UserHome", home, ...(args.includes("-Budget") ? [] : ["-Budget", PATIENT_MS]), ...args],
  { timeout: PATIENT_MS, windowsHide: true, maxBuffer: 8 << 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr })));

/** Every line about a session, with all its transcripts read. Branches have their own tests. It doesn't say which process
 *  is in front, so the script looks for every Claude in the terminal. */
export async function linesOf(terminal) {
  const { stdout } = await run(home, "-Terminal", terminals[terminal].pid);
  return named(home, stdout).replace(/^B\t.*\n/gm, "");
}

/** What Windows wrote in its event log about PowerShell since then, of any program: the kind and the text of each entry. */
export function logged(since) {
  const read = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
foreach ($log in 'Windows PowerShell', 'Microsoft-Windows-PowerShell/Operational') {
  foreach ($entry in Get-WinEvent -FilterHashtable @{ LogName = $log; StartTime = [DateTime]::Parse('${since.toISOString()}') } -ErrorAction SilentlyContinue) { ConvertTo-Json -Compress @{ id = $entry.Id; text = $entry.ToXml() } }
}`;
  const text = execFileSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", read], { encoding: "utf8", maxBuffer: 512 << 20, env: { ...process.env, PSModulePath: "" } });
  return text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
}

/** The branch lookup of one transcript, with the code and the text that the macOS script gives. The script only looks at
 *  those of a session, so the transcript becomes the main one of a Claude, which is this process. */
export async function lookUp(home, path) {
  const file = join(home, ".claude/projects", path), main = file.replace(/[^\\]*$/, `${NEW}.jsonl`), sessions = join(home, ".claude/sessions");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify({ sessionId: NEW, startedAt: START, entrypoint: "cli" }));
  rmSync(main, { force: true });
  try { linkSync(file, main); } catch { /* It isn't there. */ }
  let mark = "1";
  try { mark = markOf(main); } catch { /* The same. */ }
  const { code, stdout, stderr } = await run(home, "-Foreground", process.pid, "-Branch", mark);
  const [, , answer = "5", name] = (/^B\t.*$/m.exec(stdout)?.[0] ?? "").split("\t"); // Without an answer it isn't known, as reader-windows.js has it.
  return { code: code || Number(answer), stdout: name ? `${name}\n` : "", stderr };
}

/** Makes a file or folder impossible to read, and undoes it. Everyone (S-1-1-0) is refused, also administrators. */
const access = (...args) => execFileSync("icacls", args, { stdio: "ignore" });
export const lock = (path) => access(path, "/deny", `*S-1-1-0:${path.endsWith(".jsonl") || path.endsWith("HEAD") ? "" : "(OI)(CI)"}(RD)`);
export const unlock = (path) => access(path, "/remove:d", "*S-1-1-0");
export const CANT_LOCK = false;

/** The hardest names a file and a folder can have here: none can have quotes, backslashes, "*" or a space at the end. */
export const HARD_FILE = { path: "C:\\Users\\me\\my app/it's [a] \u2019b\u2019 ñ 😀.md", name: "it's [a] \u2019b\u2019 ñ 😀.md" };
export const NAMES = ["my app", "it's 'q'", "a;b & c", "%TEMP%", "ñandú é", "$(touch x) `id` [a]", "-n", " x", "中文 😀"];
