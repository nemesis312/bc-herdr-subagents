// Reads Claude Code's files on macOS: the only file that knows about the shell and its scripts. What a reader must do is
// in docs/reader.md. `exec` comes in as an argument, so Node can test this without Herdr.
import { Branches } from "./branches.js";
import { parseList, parseRead, pickSession, staleFiles } from "./collect.js";
import { BRANCH, LIST, PROMPTS, READ } from "./script.js";

const READERS = 4; // Reading is all CPU: four processes load the largest session seen (about 750 MB) in under 2 s.
// On the first load, the most one process gets at a time. Nothing is known of a run that had no time for all its files, so
// a session too big for one refresh would never get anywhere with longer ones. Each takes about a second.
const FIRST_BYTES = 100e6;
const NO_TIME_MS = 100; // A timer may end a run a little before its time is over.

/** Splits files into groups of similar size, so the processes finish together. */
function share(files) {
  const groups = Array.from({ length: Math.min(READERS, files.length) }, () => ({ size: 0, paths: [] }));
  for (const file of [...files].sort((a, b) => b.size - a.size)) {
    const group = groups.reduce((a, b) => (b.size < a.size ? b : a));
    group.size += file.size;
    group.paths.push(file.path);
  }
  return groups.map((group) => group.paths);
}

/** Splits a group's paths into parts that aren't over FIRST_BYTES, unless a single file is. `sizeOf` has their sizes. */
function inParts(paths, sizeOf) {
  const parts = [];
  let left = 0;
  for (const path of paths) {
    if (!parts.length || sizeOf.get(path) > left) { parts.push([]); left = FIRST_BYTES; }
    parts.at(-1).push(path);
    left -= sizeOf.get(path);
  }
  return parts;
}

export class MacReader {
  /** `pids(terminal)` gives that terminal's processes, as Herdr has them: `foreground`, the one in front, and `own`, the
   *  one it started. Either may be missing. */
  constructor({ exec, home, pids = () => null, now = Date.now }) {
    Object.assign(this, { exec, home, pids });
    this.loaded = null; // The session whose transcripts have all been read once.
    this.branches = new Branches({ now, ask: (path, options) => this.run(BRANCH, [path], options) });
  }

  run(script, args, options) {
    return this.exec("/bin/sh", ["-c", script, "subagents", this.home, ...args], options);
  }

  async sh(timeLeft, script, ...args) {
    const { code, stdout } = await this.run(script, args, { timeout: timeLeft() });
    if (code !== 0) throw new Error(`The script ended with ${code}`);
    return stdout;
  }

  /** What was typed in a transcript, in a run of its own, so nothing waits for it. Null if it can't be understood. */
  async messages({ path }, options) {
    const { code, stdout } = await this.run(PROMPTS, [path], options);
    return code === 0 ? stdout : null;
  }

  async refresh(terminal, { session: last, known, timeLeft }) {
    const { foreground, own } = this.pids(terminal) ?? {}, pid = (value) => (Number.isInteger(value) && value > 0 ? `${value}` : "");
    const processes = pid(foreground) || pid(own) ? [pid(foreground), pid(own)] : [];
    let list = parseList(await this.sh(timeLeft, LIST, terminal, last, ...processes));
    const session = pickSession(list.registry);
    if (!session) return { session };
    if (session.id !== last) {
      // The first run, or /clear: only now is it known which session's files to list.
      try { list = parseList(await this.sh(timeLeft, LIST, terminal, session.id, ...processes)); } catch { return { session }; }
    }
    const { metas, transcripts } = list;
    const stale = staleFiles(list, known), sizeOf = new Map(stale.map(({ path, size }) => [path, size])), isFirst = this.loaded !== session.id;
    const reads = [];
    let incomplete = false, unfinished = false;
    await Promise.all(share(stale).map(async (paths) => {
      for (const part of isFirst ? inParts(paths, sizeOf) : [paths]) {
        try { reads.push(parseRead(await this.sh(timeLeft, READ, ...part))); } catch {
          // After the first load, a refresh without time for everything is a failure like any other.
          if (isFirst && timeLeft() <= NO_TIME_MS) unfinished = true;
          else incomplete = true;
          return;
        }
      }
    }));
    const failed = reads.flatMap((read) => read.failed);
    if (incomplete) unfinished = false;
    if (!incomplete && !unfinished && !failed.length) this.loaded = session.id;
    return { session, metas, transcripts, fresh: new Map(reads.flatMap((read) => [...read.files])), failed, incomplete, unfinished };
  }
}
