// Reads Claude Code's files on macOS: the only file that knows about the shell and its scripts. What a reader must do is
// in docs/reader.md. `exec` comes in as an argument, so Node can test this without Herdr.
import { Branches } from "./branches.js";
import { parseList, parseRead, pickSession, staleFiles } from "./collect.js";
import { BRANCH, LIST, READ } from "./script.js";

const READERS = 4; // Reading is all CPU: four processes load the largest session seen (about 750 MB) in under 2 s.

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

export class MacReader {
  constructor({ exec, home, now = Date.now }) {
    this.exec = exec;
    this.home = home;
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

  async refresh(terminal, { session: last, known, timeLeft }) {
    let list = parseList(await this.sh(timeLeft, LIST, terminal, last));
    const session = pickSession(list.registry);
    if (!session) return { session };
    if (session.id !== last) {
      // The first run, or /clear: only now is it known which session's files to list.
      try { list = parseList(await this.sh(timeLeft, LIST, terminal, session.id)); } catch { return { session }; }
    }
    const { metas, transcripts } = list;
    let incomplete = false;
    const reads = await Promise.all(share(staleFiles(list, known)).map((paths) => this.sh(timeLeft, READ, ...paths).then(parseRead)
      .catch(() => { incomplete = true; return { files: [], failed: [] }; })));
    return { session, metas, transcripts, fresh: new Map(reads.flatMap((read) => [...read.files])), failed: reads.flatMap((read) => read.failed), incomplete };
  }
}
