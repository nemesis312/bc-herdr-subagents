// Looks up the branch of each agent's folder, apart from everything else: nothing waits for it. For a reader that can
// ask about one folder at a time. No Herdr imports, so Node can test it.

const LIMIT_MS = 2000;
const AGAIN_MS = 5000; // Someone can switch branches without Claude, so a quiet transcript says nothing.
// A folder may be forbidden, or waiting for the user to answer macOS. Asking again must be rare, but must happen.
const WAIT_MS = 60000, LONGEST_MS = 5 * 60000;
const AT_ONCE = 8; // Each one is a shell and the few programs it runs.
const LONGEST_NAME = 200;

/** A branch name that is safe to draw, or null. */
export const branchName = (raw) => [...(raw ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")].slice(0, LONGEST_NAME).join("").trim() || null;

export class Branches {
  /** `ask(path, { timeout })` runs a lookup for one transcript, and gives its exit code and what it printed. `again` is how
   *  soon to ask again, `limit` the longest a lookup may take, and `atOnce` how many may run together. */
  constructor({ ask, now, again = AGAIN_MS, limit = LIMIT_MS, atOnce = AT_ONCE }) {
    Object.assign(this, { ask, now, again, limit, atOnce });
    this.all = new Map(); // agent ID -> { name, run, at, wait, silent, failures }. By ID, because /clear moves transcripts.
  }

  /** The last branch seen, or null. */
  of(id) {
    return this.all.get(id)?.name ?? null;
  }

  forget(id) {
    this.all.delete(id);
  }

  /** Starts the lookups that are due, and returns at once. `live` has the ID and transcript of each agent whose branch may
   *  change. What is found for any other is ignored, also if its lookup had started. */
  follow(live) {
    const now = this.now(), ids = new Set(live.map(([id]) => id));
    let running = 0;
    for (const [id, entry] of this.all) {
      if (!ids.has(id)) entry.run = null;
      else if (entry.run && now - entry.run.at > this.limit) this.noAnswer(entry);
      if (entry.run) running++;
    }
    for (const [id] of live) if (!this.all.has(id)) this.all.set(id, { name: null, run: null, at: 0, wait: 0, silent: false, failures: 0 });
    // If the clock has gone back, the last time is in the future, and that counts as having waited.
    const due = live.map(([id, path]) => ({ path, entry: this.all.get(id) })).filter(({ entry }) => !entry.run && Math.abs(now - entry.at) >= entry.wait)
      .sort((a, b) => a.entry.at + a.entry.wait - b.entry.at - b.entry.wait);
    for (const { path, entry } of due.slice(0, Math.max(0, this.atOnce - running))) this.look(path, entry);
  }

  async look(path, entry) {
    const run = (entry.run = { at: this.now() });
    entry.at = run.at;
    entry.wait = this.again;
    let result;
    // Each has its own process, so one that waits doesn't hold up the others.
    try { result = await this.ask(path, { timeout: this.limit }); } catch { /* It took too long. */ }
    if (entry.run !== run) return;
    if (this.now() - run.at > this.limit) return this.noAnswer(entry);
    if (result?.code === 4) return this.backOff(entry);
    if (result?.code !== 0 && result?.code !== 5) return this.noAnswer(entry);
    entry.run = null;
    entry.silent = false;
    entry.failures = 0;
    if (result.code === 0) entry.name = branchName(result.stdout);
  }

  /** Once may be a busy computer. */
  noAnswer(entry) {
    if (entry.silent) return this.backOff(entry);
    entry.silent = true;
    entry.run = null;
  }

  /** The agent may have moved, so the last branch seen may be wrong. */
  backOff(entry) {
    entry.name = null;
    entry.silent = true;
    entry.wait = Math.min(WAIT_MS * 2 ** entry.failures++, LONGEST_MS);
    entry.run = null;
  }
}
