// Reads Claude Code's files on Windows, with one run of reader.ps1 per refresh. What a reader must do is in
// docs/reader.md. Everything from Herdr comes in as an argument, so Node can test this without it.
import { Branches, branchName } from "./branches.js";
import { BIG, parseList, parseRead, pickSession, staleFiles } from "./collect.js";

// The full path, so a program with the same name in another folder can't take its place.
export const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
// RemoteSigned holds for this run only. Windows refuses every script file otherwise, and a company's policy still wins.
const OPTIONS = ["-NoLogo", "-NoProfile", "-NonInteractive"], ALLOW = ["-ExecutionPolicy", "RemoteSigned"];
// Windows takes 32,767 characters, and some are for the program's path and the quotes.
const LONGEST = 32000;
const SAVE_MS = 1000; // What the script leaves free of its time: to start, and to print what it read.
const FRESH_MS = 2000; // Times are in whole seconds, so a file this new can change again without a new stamp.
const MARGIN = 2; // In seconds. A file can change while the run that lists it is still going on.
const MOST_DUE = 100; // Branches to ask about in one run. The script looks up fewer.
const AGAIN_MS = 30000;
// A folder on the network has a run of its own, which includes starting PowerShell.
const APART = { again: AGAIN_MS, limit: 5000, atOnce: 4 };
const ALONE_MS = 60000; // After a run with messages that failed, how long the agents are read without them.
const NO_CLAUDE_FOLDER = 3, REFUSED = 4, UNKNOWN = 5, APART_CODE = 6, CHOSEN = 5;

// Whether the script may run, or why it didn't, without looking at error messages, as those are translated. Commands are
// allowed where script files aren't. It says only one of three words, and takes no values: it runs in the mod's folder.
// RemoteSigned would count more than what the person chose for themselves or this PC, so that is respected here.
export const WHY = [
  "$env:PSModulePath = $PSHOME + '\\Modules'", // PowerShell 7 leaves its own there, which 5.1 can't load.
  "$company = $policy = 'Undefined'",
  "foreach ($scope in 'MachinePolicy', 'UserPolicy') { if ($company -eq 'Undefined') { $company = [string](Get-ExecutionPolicy -Scope $scope) } }",
  "foreach ($scope in 'CurrentUser', 'LocalMachine') { if ($policy -eq 'Undefined') { $policy = [string](Get-ExecutionPolicy -Scope $scope) } }",
  "if ($company -ne 'Undefined') { $policy = $company }",
  "$marked = @(Get-Content -LiteralPath .\\reader.ps1 -Stream Zone.Identifier -ErrorAction SilentlyContinue) -match '^ZoneId=[34]'",
  "if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage' -or $policy -in 'Restricted', 'AllSigned', 'Default') { 'forbidden' } elseif ($marked -and $company -ne 'Bypass') { 'marked' } else { 'failed' }",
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
      if (answer.code !== UNKNOWN) entry.apart = answer.code === APART_CODE;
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

/** The `P` lines, or null if the `M` line of that transcript says they can't be understood. Undefined without one. */
export function parseMessages(stdout, path) {
  const rows = stdout.split("\n"), code = rows.map((line) => line.split("\t")).find(([kind, of]) => kind === "M" && of === path)?.[2];
  return code === undefined ? undefined : code === "0" ? rows.filter((line) => line.startsWith("P\t")).join("\n") : null;
}

/** What the script gets about the files of the last run, as reader.ps1 describes. Windows logs it, several times for each
 *  start, so it's short and has no paths or IDs. `listed` has those files by path, `read` the stamp of each one that was
 *  read, `waiting` the big ones read a moment ago, and `due` the paths of those whose branch is due. `started` is when
 *  that run did. If they don't all fit in `room`, those left out are read again, which takes longer but is never wrong. */
export function describe({ listed, main, read, waiting, due, started, room }) {
  if (!main) return [];
  const seconds = ({ ms }) => ms / 1000;
  // What changes later can't have an older time than the newest one seen, or than that run. Those near it are told apart.
  const since = Math.max(0, Math.floor(Math.min(started, Math.max(...[...listed.values()].map(({ ms }) => ms))) / 1000) - MARGIN);
  const unread = [], later = [], missed = new Set();
  for (const [path, file] of listed) {
    if (read.get(path) !== file.stamp) { missed.add(file.stamp); if (seconds(file) < since) unread.push(file); } else if (seconds(file) >= since) later.push(file);
  }
  const args = ["-Main", main.inode, "-Since", `${since}`];
  room -= args.join(" ").length;
  const add = (name, items) => {
    const fits = [];
    room -= name.length + 4;
    for (const item of new Set(items)) if ((room -= item.length + 1) >= 0) fits.push(item); else break;
    if (fits.length) args.push(name, fits.join(","));
    return fits.length === new Set(items).size;
  };
  // Without these, the script would think that it doesn't have to read them.
  if (!add("-Again", unread.map(({ inode }) => inode))) return [];
  add("-Ask", due.slice(0, MOST_DUE).map((path) => listed.get(path)?.inode).filter(Boolean));
  add("-Wait", waiting.map(({ inode, size }) => `${inode}:${size}`));
  // Two files can have the same stamp. Then both are read again, as the script would skip both.
  add("-Same", later.filter(({ stamp }) => !missed.has(stamp)).sort((a, b) => b.size - a.size).map(({ stamp }) => stamp));
  return args;
}

export class WindowsReader {
  /** `script` is the full path of reader.ps1. `pids(terminal)` gives that terminal's processes, as Herdr has them:
   *  `foreground`, the one in front, and `own`, the one it started. One that isn't known may be missing. */
  constructor({ exec, script, pids, now = Date.now, powershell = POWERSHELL }) {
    Object.assign(this, { exec, pids, now, powershell });
    this.folder = script.replace(/[\\/][^\\/]*$/, "");
    this.allowed = false; // Nobody has asked yet whether the person lets script files run.
    this.last = { listed: new Map(), main: null, started: 0 }; // What the last run listed.
    this.unfinished = false; // Whether the last run had no time for every transcript.
    this.metas = new Map(); // path -> { stamp, fields } of each meta.json, so the script reads only those that change
    this.failedAt = -Infinity; // When a run that also picked the messages failed, in case that was why.
    /** Why the last run couldn't read anything: null if it could, "forbidden" if this PC doesn't allow scripts, "marked"
     *  if Windows marked the file as downloaded, and "failed" for anything else. */
    this.problem = null;
    this.branches = new WindowsBranches({ now, ask: (path, { timeout }) => this.lookUp(path, timeout) });
  }

  /** Windows logs the arguments, so they must never have anything private, such as the folder of the script. */
  run(args, timeout) {
    return this.exec(this.powershell, [...OPTIONS, ...ALLOW, "-File", ".\\reader.ps1", ...args], { timeout, cwd: this.folder });
  }

  processes(terminal) {
    const { foreground, own } = this.pids(terminal) ?? {}, pid = (value) => (Number.isInteger(value) && value > 0 ? value : 0);
    return pid(foreground) || pid(own) ? ["-Foreground", `${pid(foreground)}`, "-Terminal", `${pid(own)}`] : null;
  }

  /** One branch, in a run of its own: what `Branches` expects. */
  async lookUp(path, timeout) {
    const file = this.last.listed.get(path), processes = this.processes(this.terminal);
    if (!file || !processes) return { code: UNKNOWN, stdout: "" };
    const { code, stdout } = await this.run([...processes, "-Branch", file.inode], timeout);
    if (code !== 0) return { code: 1, stdout: "" };
    const answer = parseBranches(stdout).get(path); // Without one, the transcript is being moved.
    return answer ? { code: answer.code, stdout: answer.name } : { code: UNKNOWN, stdout: "" };
  }

  async why(timeout) {
    try {
      const { stdout } = await this.exec(this.powershell, [...OPTIONS, "-Command", WHY], { timeout, cwd: this.folder });
      return /^(forbidden|marked)\s*$/.exec(stdout)?.[1] ?? "failed";
    } catch { return "failed"; }
  }

  async refresh(terminal, { known, timeLeft, owed, messages }, second = false) {
    const processes = this.processes(terminal);
    if (!processes) return { session: undefined };
    this.terminal = terminal;
    if (!this.allowed) {
      const why = await this.why(timeLeft());
      if (why !== "failed") {
        this.problem = why;
        throw new Error(`The script can't run: ${why}`);
      }
      this.allowed = true;
    }
    const timeout = timeLeft(), started = this.now();
    const args = [...processes, "-Budget", `${Math.max(1, Math.round(timeout - SAVE_MS))}`];
    // The small ones go first, so while some keep changing, a big one would never get its turn.
    const [first] = [...(owed ?? [])].map((path) => this.last.listed.get(path)).filter(Boolean).sort((a, b) => b.size - a.size);
    // A failure here must not keep the agents from being read, so for a while it goes without the messages.
    const picks = Boolean(messages) && Math.abs(started - this.failedAt) >= ALONE_MS, again = picks && messages.due ? this.last.main : null;
    const goesFirst = first ?? again;
    if (goesFirst) args.push("-First", `${goesFirst.inode}:${goesFirst.size}`);
    const last = picks ? ["-Prompts"] : [];
    const used = [this.powershell, ...OPTIONS, ...ALLOW, "-File", ".\\reader.ps1", ...args, ...last].reduce((sum, arg) => sum + arg.length + 3, 100);
    const read = new Map([...known, ...this.metas].map(([path, { stamp }]) => [path, stamp]));
    if (again) read.delete(again.path); // Then the script reads it, though it didn't change.
    const idOf = (path) => /\/agent-([0-9a-f]+)\./.exec(path)?.[1], finished = new Set([...this.metas].filter(([, { fields }]) => fields.finished).map(([path]) => idOf(path)));
    const waiting = [...known].filter(([path, { recent, size }]) => recent && size > BIG && path !== again?.path && !finished.has(idOf(path))).map(([, file]) => file);
    const text = describe({ ...this.last, read, waiting, due: this.branches.due(), room: LONGEST - used });
    let result;
    try { result = await this.run([...args, ...text, ...last], timeout); } catch (error) {
      this.problem = "failed";
      if (picks) this.failedAt = this.now();
      throw error;
    }
    const { code, stdout } = result;
    if (code !== 0) {
      this.problem = code === NO_CLAUDE_FOLDER ? null : code === CHOSEN ? "forbidden" : await this.why(timeLeft());
      if (picks && this.problem === "failed") this.failedAt = this.now();
      this.allowed = this.problem === null || this.problem === "failed"; // Otherwise the next refresh asks first.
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
    this.last = { started, main: list.transcripts.get("main"), listed: new Map([...list.metas.values(), ...list.transcripts.values()].map((file) => [file.path, file])) };
    // Until everything is read nobody takes them, so those of the runs before are kept.
    this.branches.found = new Map([...(second || this.unfinished ? this.branches.found : []), ...parseBranches(stdout)]);
    const { files, failed: refused } = parseRead(stdout), stale = new Set(staleFiles(list, known).map(({ path }) => path));
    const fresh = new Map([...files].filter(([path]) => stale.has(path))), failed = refused.filter((path) => stale.has(path)), isCut = stdout.split("\n").includes("I");
    // Messages that there was no time for are nothing that the agents miss.
    const unfinished = isCut && (!again || [...stale].some((path) => !fresh.has(path) && !failed.includes(path)));
    this.unfinished = unfinished;
    const main = this.last.main, lines = picks && main ? parseMessages(stdout, main.path) : undefined;
    const answer = (lines) => (lines === undefined ? undefined : { file: main, lines });
    const seen = { session, metas: list.metas, transcripts: list.transcripts, fresh, failed, unfinished };
    // Without an answer they couldn't be read, unless there was no time.
    if (messages && main && !session.unsure) seen.messages = answer(lines === undefined && !isCut && (messages.due || stale.has(main.path)) ? null : lines);
    // The script only knows marks, so it takes a file that was moved, as happens after /clear, for the one that was read.
    // Now that its path is here, a second run reads it. This is rare.
    const skipped = [...stale].some((path) => !fresh.has(path) && !failed.includes(path));
    if (!skipped || unfinished || second) return seen;
    if (timeLeft() < 3 * SAVE_MS) { // The next run reads it. Until then nobody may take it for one without data.
      this.unfinished = true;
      return { ...seen, unfinished: true };
    }
    const stamps = new Map([...list.transcripts.values()].filter(({ path }) => fresh.has(path)).map((file) => [file.path, file]));
    const next = await this.refresh(terminal, { known: new Map([...known, ...[...stamps].map(([path, file]) => [path, { ...file, recent: false }])]), timeLeft, messages: lines === undefined && messages && !session.unsure ? { due: true } : null }, true);
    if (next.session?.id !== session.id) return next;
    // What the first run read still counts, unless the file changed since then.
    const same = [...next.transcripts.values()].filter(({ path, stamp }) => stamps.get(path)?.stamp === stamp).map(({ path }) => [path, fresh.get(path)]);
    return { ...next, fresh: new Map([...same, ...next.fresh]), messages: next.messages ?? answer(lines) };
  }
}
