// Reads Claude Code's files on Windows, with one run of reader.ps1 per refresh. What a reader must do is in
// docs/reader.md. Everything from Herdr comes in as an argument, so Node can test this without it.
import { Branches, branchName } from "./branches.js";
import { parseList, parseRead, pickSession, staleFiles } from "./collect.js";

// The full path, so a program with the same name in another folder can't take its place.
export const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
// RemoteSigned holds for this run only. Windows refuses every script file otherwise, and a company's policy still wins.
const OPTIONS = ["-NoLogo", "-NoProfile", "-NonInteractive"], ALLOW = ["-ExecutionPolicy", "RemoteSigned"];
// Windows takes 32,767 characters, and some are for the program's path and the quotes.
const LONGEST = 32000;
const SAVE_MS = 1000; // What the script leaves free of its time: to start, and to print what it read.
const FRESH_MS = 2000; // Times are in whole seconds, so a file this new can change again without a new stamp.
const AGAIN_MS = 30000;
// A folder on the network has a run of its own, which includes starting PowerShell.
const APART = { again: AGAIN_MS, limit: 5000, atOnce: 4 };
const NO_CLAUDE_FOLDER = 3, REFUSED = 4, APART_CODE = 6;

// Why the script didn't run, without looking at error messages, as those are translated. Commands are allowed where
// script files aren't. It says only one of three words, and takes no values: it runs in the mod's folder.
export const WHY = [
  "$env:PSModulePath = $PSHOME + '\\Modules'", // PowerShell 7 leaves its own there, which 5.1 can't load.
  "$policy = 'Undefined'",
  "foreach ($scope in 'MachinePolicy', 'UserPolicy') { if ($policy -eq 'Undefined') { $policy = [string](Get-ExecutionPolicy -Scope $scope) } }",
  "$marked = @(Get-Content -LiteralPath .\\reader.ps1 -Stream Zone.Identifier -ErrorAction SilentlyContinue) -match '^ZoneId=[34]'",
  "if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage' -or $policy -in 'Restricted', 'AllSigned', 'Default') { 'forbidden' } elseif ($marked -and $policy -ne 'Bypass') { 'marked' } else { 'failed' }",
].join("; ");

/** The branches of each agent. The script looks them up while it reads the rest, except in folders that may not answer. */
class WindowsBranches {
  constructor({ now, ask }) {
    this.now = now;
    this.all = new Map(); // agent ID -> { path, name, at, apart }
    this.live = new Set();
    this.found = new Map(); // path -> what the last run said
    this.apart = new Branches({ now, ask, ...APART });
  }

  /** The transcripts to ask about in the next run, those that have waited the longest first. */
  due() {
    const now = this.now();
    return [...this.all].filter(([id, { at }]) => this.live.has(id) && Math.abs(now - at) >= AGAIN_MS)
      .sort(([, a], [, b]) => a.at - b.at || 0).map(([, { path }]) => path);
  }

  follow(live) {
    const at = this.now();
    this.live = new Set(live.map(([id]) => id));
    for (const [id, path] of live) {
      const entry = this.all.get(id) ?? { name: null, at: -Infinity, apart: false }, answer = this.found.get(path);
      this.all.set(id, entry);
      entry.path = path;
      if (!answer) continue;
      entry.at = at;
      if (answer.code === 0) entry.name = branchName(answer.name);
      else if (answer.code === REFUSED) entry.name = null;
      if (entry.apart && (answer.code === 0 || answer.code === REFUSED)) this.apart.forget(id);
      if (answer.code !== 5) entry.apart = answer.code === APART_CODE; // 5 is not known yet.
    }
    this.found = new Map();
    this.apart.follow(live.filter(([id]) => this.all.get(id).apart));
  }

  of(id) {
    const entry = this.all.get(id);
    return (entry?.apart ? this.apart.of(id) : entry?.name) ?? null;
  }

  forget(id) {
    this.all.delete(id);
    this.apart.forget(id);
  }
}

/** The `B` lines: path -> { code, name }. */
export function parseBranches(stdout) {
  const rows = stdout.split("\n").map((line) => line.split("\t")).filter(([kind]) => kind === "B");
  return new Map(rows.map(([, path, code, name]) => [path, { code: Number(code), name }]));
}

/** What the script gets about files already read, as reader.ps1 describes. If they don't all fit in `room`, those left
 *  out are read again, which takes longer but is never wrong: the smallest ones, after those whose branch is due. */
export function describe({ known, metas, due, room }) {
  const items = new Map(), wanted = new Set(due);
  const item = (path, end) => {
    const name = path.slice(0, -end.length);
    if (!items.has(name)) items.set(name, { transcript: "", meta: "", size: 0, asked: false });
    return items.get(name);
  };
  for (const path of due) item(path, ".jsonl").asked = true;
  for (const [path, { stamp, size, recent }] of known) Object.assign(item(path, ".jsonl"), { transcript: stamp + (recent ? "r" : ""), size });
  for (const [path, { stamp, fields }] of metas) item(path, ".meta.json").meta = stamp + (fields.finished ? "f" : "");

  const folders = new Map();
  for (const [name, { transcript, meta, asked }] of [...items].sort(([, a], [, b]) => b.asked - a.asked || b.size - a.size)) {
    const folder = name.slice(0, name.lastIndexOf("/") + 1);
    const text = `${asked ? "+" : ""}${name.slice(folder.length).replace(/^agent-/, "")}*${transcript}*${meta}`;
    const length = text.length + 1 + (folders.has(folder) ? 0 : folder.length + 1);
    if (length > room) continue;
    room -= length;
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder).push(text);
  }
  return [...folders].map(([folder, texts]) => [folder, ...texts].join("|")).join("|");
}

export class WindowsReader {
  /** `script` is the full path of reader.ps1. `pids(terminal)` gives that terminal's processes, as Herdr has them:
   *  `foreground`, the one in front, and `own`, the one it started. One that isn't known may be missing. */
  constructor({ exec, home, script, pids, now = Date.now, powershell = POWERSHELL }) {
    Object.assign(this, { exec, home, script, pids, now, powershell });
    this.metas = new Map(); // path -> { stamp, fields } of each meta.json, so the script reads only those that change
    /** Why the last run couldn't read anything: null if it could, "forbidden" if this PC doesn't allow scripts, "marked"
     *  if Windows marked the file as downloaded, and "failed" for anything else. */
    this.problem = null;
    this.branches = new WindowsBranches({ now, ask: (path, { timeout }) => this.lookUp(path, timeout) });
  }

  run(args, timeout) {
    return this.exec(this.powershell, [...OPTIONS, ...ALLOW, "-File", this.script, "-UserHome", this.home, ...args], { timeout });
  }

  /** One branch, in a run of its own: what `Branches` expects. */
  async lookUp(path, timeout) {
    const { code, stdout } = await this.run(["-Branch", path], timeout);
    const answer = parseBranches(stdout).get(path);
    return code === 0 && answer ? { code: answer.code, stdout: answer.name } : { code: 1, stdout: "" };
  }

  async why(timeout) {
    try {
      const cwd = this.script.replace(/[\\/][^\\/]*$/, "");
      const { stdout } = await this.exec(this.powershell, [...OPTIONS, "-Command", WHY], { timeout, cwd });
      return /^(forbidden|marked)\s*$/.exec(stdout)?.[1] ?? "failed";
    } catch { return "failed"; }
  }

  async refresh(terminal, { known, timeLeft }) {
    const { foreground, own } = this.pids(terminal) ?? {}, pid = (value) => (Number.isInteger(value) && value > 0 ? value : 0);
    if (!pid(foreground) && !pid(own)) return { session: undefined };
    const timeout = timeLeft();
    const args = ["-Foreground", `${pid(foreground)}`, "-Terminal", `${pid(own)}`, "-Budget", `${Math.max(1, Math.round(timeout - SAVE_MS))}`];
    const used = [this.powershell, ...OPTIONS, ...ALLOW, this.script, this.home, ...args].reduce((sum, arg) => sum + arg.length + 3, 100);
    const text = describe({ known, metas: this.metas, due: this.branches.due(), room: LONGEST - used });
    let result;
    try { result = await this.run(text ? [...args, "-Known", text] : args, timeout); } catch (error) { this.problem = "failed"; throw error; }
    const { code, stdout } = result;
    if (code !== 0) {
      this.problem = code === NO_CLAUDE_FOLDER ? null : await this.why(timeLeft());
      throw new Error(`The script ended with ${code}`);
    }
    this.problem = null;

    const list = parseList(stdout), session = pickSession(list.registry);
    if (!session) return { session };
    const metas = new Map();
    for (const file of list.metas.values()) {
      const before = this.metas.get(file.path);
      // One that didn't change has no A line. One that is half-written doesn't either, but its stamp is new.
      file.fields ??= before?.stamp === file.stamp ? before.fields : undefined;
      if (file.fields && Math.abs(this.now() - file.ms) > FRESH_MS) metas.set(file.path, { stamp: file.stamp, fields: file.fields });
    }
    this.metas = metas;
    this.branches.found = parseBranches(stdout);
    const { files, failed } = parseRead(stdout), stale = new Set(staleFiles(list, known).map(({ path }) => path));
    return {
      session, metas: list.metas, transcripts: list.transcripts, fresh: new Map([...files].filter(([path]) => stale.has(path))),
      failed: failed.filter((path) => stale.has(path)), incomplete: /^I$/m.test(stdout),
    };
  }
}
