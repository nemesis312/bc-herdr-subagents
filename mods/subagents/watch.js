// Decides when the panel reads again on Windows, where each read starts PowerShell. How often, and why, is in
// docs/reader.md. Herdr's functions come in as arguments, so Node can test this with a made-up clock and watcher.
import { BIG, BIG_MS, RUN_MS } from "./collect.js";
import { statusOf } from "./model.js";

const REST = 2, LEAST_REST_MS = 5000; // After a run, it rests twice what the run took, and at least this.
const SHORT_REST_MS = 1000; // At least this instead, while the person waits for something to appear.
const HURRY_AGAIN_MS = 30000; // Claude's own file and the process in front may change often, and then they can't hurry it.
const CHECK_MS = 60000; // In case a change was missed.
const BRANCHES_MS = 30000;
const TRIES = 3; // Runs that fail in a row, before only a change or the slow check starts another.
const WATCH_AGAIN_MS = 1000; // Asking Herdr to watch a folder that isn't there costs next to nothing.

/** "windows", "wsl" when Herdr works inside it, or null for any other system. Takes Herdr's window() and settings().
 *  Only window() knows the system, so wait until there is one. */
export const systemOf = (window, settings) => (window?.platform !== "windows" ? null : settings?.wsl ? "wsl" : "windows");

/** A terminal's processes, as the Windows reader wants them, from Herdr's terminals(). `others` has those of the other
 *  terminals on this PC: the numbers of another machine mean nothing here. */
export function processesOf(terminal, terminals) {
  const here = terminals.filter(({ address }) => address && !address.includes("/")), mine = here.find(({ address }) => address === terminal);
  return { foreground: mine?.foreground?.pid, own: mine?.pid, others: new Set(here.filter((each) => each !== mine).flatMap(({ pid, foreground }) => [pid, foreground?.pid])) };
}

/** The collector of one terminal, and when it's time for it to run. */
export class Pace {
  /** `processes()` is what processesOf() says about this terminal now. */
  constructor({ collector, processes, now = Date.now }) {
    Object.assign(this, { collector, processes, now });
    this.wanted = 0; // From when on there is something to read, or null if nothing changed.
    this.run = null;
    this.started = this.ended = this.asked = -Infinity; // `asked` is the last run that had branches to look up.
    this.took = 0; // How long the last run took.
    this.soon = false; // Whether the next run may start after the short rest.
    this.hurried = -Infinity;
    this.failures = 0;
    this.claude = null; // The process in front, once it's known to be a Claude.
  }

  /** Why nothing can be read: what the reader says. */
  get problem() {
    return this.collector.reader.problem;
  }

  // Also true when the clock has gone back: that time would otherwise stay in the future.
  passed(at, ms) {
    return Math.abs(this.now() - at) >= ms;
  }

  /** What was typed in the session, as the collector has it. */
  get prompts() {
    return this.collector.prompts;
  }

  /** Turns "Your messages" on or off. Once it's on, the transcript must be read though nothing changed. */
  showMessages(on) {
    const is = this.collector.showMessages(on);
    if (is && on) this.missed();
    return is;
  }

  readMessages() {
    return this.collector.readMessages();
  }

  /** The last result with the branches found since then, or null if there are no new ones. */
  withBranches() {
    return this.collector.withBranches();
  }

  /** How long to rest after the last run. */
  get rest() {
    return Math.max(this.soon ? SHORT_REST_MS : LEAST_REST_MS, REST * this.took);
  }

  /** There may be another session to show. */
  hurry() {
    if (!this.passed(this.hurried, HURRY_AGAIN_MS)) return;
    this.hurried = this.now();
    this.soon = true;
  }

  want(at) {
    this.wanted = this.wanted === null ? at : Math.min(this.wanted, at);
  }

  /** Something may have changed while nothing was watching. */
  missed() {
    this.failures = Math.min(this.failures, TRIES - 1); // One more try, also if this PC didn't let the script run.
    this.soon = true;
    this.want(this.now());
  }

  /** Takes the paths that changed in "sessions" or "projects". Their start depends on how Windows writes it, such as
   *  \\?\C:\, so only the names count. */
  changed(folder, paths) {
    for (const path of paths) {
      const names = path.split(/[\\/]/), name = names.at(-1);
      // Herdr gives the folder itself when there were too many changes to list.
      if (name !== folder && !(folder === "sessions" ? this.isRegistry(name) : this.isOurs(names))) continue;
      this.want(this.readable(name));
      if (folder === "sessions") this.hurry(); // After /clear.
    }
  }

  /** Whether a file in "sessions" may be about this terminal. After /clear it is the only one that says so. */
  isRegistry(name) {
    const pid = Number(/^(\d+)\.json$/.exec(name)?.[1]), { foreground, own, others } = this.processes();
    if (!pid) return false;
    if (pid === foreground) this.claude = pid;
    if (pid === foreground || pid === own) return true;
    // Any other process may be a Claude behind a second shell, unless the one in front is already a Claude.
    return !others.has(pid) && !(this.claude && this.claude === foreground);
  }

  /** Whether a path in "projects" is of this session. A running agent's transcript stays in the old one after /clear. */
  isOurs(names) {
    const { session, agents } = this.collector;
    return Boolean(session) && (names.includes(session) || names.at(-1) === `${session}.jsonl` || agents.has(/^agent-([0-9a-f]+)\./.exec(names.at(-1))?.[1]));
  }

  /** From when on it makes sense to read a file that changed: a big transcript has to wait since the last time. */
  readable(name) {
    const big = [...this.collector.files].find(([path, { size }]) => size > BIG && path.endsWith(`/${name}`))?.[1];
    return big ? (this.run ? this.started : big.at) + BIG_MS : this.now();
  }

  /** An agent that is quiet may have ended without saying so, and then nothing about it changes any more. */
  get working() {
    const { session, agents } = this.collector.result ?? {};
    return Boolean(session) && (session.status === "busy" || agents.some((agent) => statusOf(agent, session.startedAt, this.now()) === "working"));
  }

  /** Nothing was read for so long that a change may have been missed. */
  get overdue() {
    return this.passed(this.started, CHECK_MS);
  }

  get inFront() {
    const { foreground, own } = this.processes();
    return `${foreground} ${own}`;
  }

  /** Whether to run now. */
  due() {
    if (this.before && this.inFront !== this.before) this.hurry();
    if (this.run ? !this.passed(this.started, RUN_MS) : !this.passed(this.ended, this.rest)) return false;
    if (this.overdue) return true;
    // When this PC doesn't let the script run, a change in Claude's files doesn't help.
    if (this.failures >= TRIES && this.problem) return false;
    if (this.wanted !== null && (this.wanted <= this.now() || this.passed(this.wanted, BIG_MS + 1))) return true;
    if (this.inFront !== this.before) return true;
    return this.working && this.passed(this.asked, BRANCHES_MS) && this.collector.reader.branches.due().length > 0;
  }

  /** Runs the collector, whose result it gives. */
  async collect(terminal) {
    const run = (this.run = {});
    this.started = this.now();
    this.before = this.inFront;
    this.soon = false;
    this.wanted = null; // What changes from now on may come too late for this run.
    if (this.collector.reader.branches.due().length) this.asked = this.started;
    const result = await this.collector.collect(terminal);
    if (this.run !== run) return result; // It took too long, and another run took over.
    this.run = null;
    this.ended = this.now();
    // The PC may have slept in the middle of the run.
    this.took = Math.min(Math.abs(this.ended - this.started), RUN_MS);
    const { failed, more, big, messages } = this.collector.left;
    this.failures = failed || !result ? this.failures + 1 : 0;
    if (big) this.want(big);
    const again = more || messages || (this.failures > 0 && this.failures < TRIES);
    if (again) this.want(this.ended);
    if (again || result?.state === "none") this.soon = true;
    return result;
  }
}

/** Follows Claude Code's folders while the panel can be seen, and tells every Pace what changed. */
export class Watch {
  /** `watch` is Herdr's watchFolder(), `folders` the path of each one by its name, and `paces()` gives those of all the
   *  terminals this panel has shown. */
  constructor({ watch, folders, paces, now = Date.now }) {
    Object.assign(this, { watch, folders, paces, now });
    this.shown = null; // { at, folders } from when the panel is shown until it's hidden.
  }

  tell(what, ...args) {
    for (const pace of this.paces()) pace[what](...args);
  }

  /** Call it often while the panel can be seen. True if the terminal it shows must be read now. `spawn` runs a job apart. */
  isDue(pace, spawn) {
    if (this.pace !== pace) pace.soon = true; // Another Claude of the same tab, whose last run may be from a moment ago.
    this.pace = pace;
    this.follow(spawn);
    if (!pace.due()) return false;
    // A watch can die without a word, as when its folder is deleted. The next call starts new ones, and then reads.
    if (!pace.overdue || Math.abs(this.now() - this.shown.at) < CHECK_MS) return true;
    this.stop();
    return false;
  }

  follow(spawn) {
    const now = this.now();
    if (!this.shown) {
      this.shown = { at: now, folders: Object.entries(this.folders).map(([name, path]) => ({ name, path, wait: null, at: -Infinity, lost: false, found: -Infinity })) };
      this.tell("missed");
    }
    const { shown } = this;
    for (const folder of shown.folders) {
      if (folder.wait) {
        if (!folder.lost) continue;
        // This time it didn't fail at once, so the folder is there. If it keeps failing, the slow check must do.
        folder.lost = false;
        if (Math.abs(now - folder.found) < CHECK_MS) continue;
        folder.found = now;
        this.tell("missed");
      } else if (Math.abs(now - folder.at) >= WATCH_AGAIN_MS) {
        folder.at = now;
        folder.wait = {}; // Until Herdr gives the real one.
        spawn(() => this.wait(folder, shown));
      }
    }
  }

  async wait(folder, shown) {
    try {
      while (this.shown === shown) {
        folder.wait = this.watch(folder.path);
        const paths = await folder.wait;
        if (this.shown !== shown) return;
        if (!paths.length) break; // Herdr stopped it.
        this.tell("changed", folder.name, paths);
      }
    } catch { /* The folder isn't there yet, or can't be watched. */ }
    Object.assign(folder, { wait: null, lost: true });
  }

  /** For when the panel is hidden or closed. */
  stop() {
    const folders = this.shown?.folders ?? [];
    this.shown = null;
    for (const { wait } of folders) wait?.cancel?.();
  }
}
