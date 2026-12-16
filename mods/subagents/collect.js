// Asks a reader for what changed, and keeps what it said about files that haven't. Each system has its own reader, which
// comes in as an argument. They all print the same lines, described in docs/reader.md, and this file parses them.
import { branchName } from "./branches.js";
import { statusOf } from "./model.js";
import { Prompts } from "./prompts.js";

export const RUN_MS = 10000;
export const EXEC_MS = RUN_MS - 500; // A script that hangs fails before its run is dropped, so the failure counts.
export const FAILURES = 3; // In a row, before a good result is given up.
export const BIG = 20e6, BIG_MS = 10000; // Reading a big transcript again on every refresh would keep a core busy.
const TERMINAL = /^t[0-9a-z]+$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TRANSCRIPT = /^\.\/[^/]+\/(?:[0-9a-f-]{36}|[0-9a-f-]{36}\/subagents\/agent-([0-9a-f]+))\.jsonl$/;
const META = /\/agent-([0-9a-f]+)\.meta\.json$/;
const EMPTY = { first: null, last: null, models: {}, tool: null, reply: null, compacted: false };

const text = (value) => (typeof value === "string" && value ? value : null);
const time = (value) => Date.parse(value) || null;
// The scripts take JSON's escapes out of the way as control characters, which JSON itself can't contain. Half of a
// character, which an escape can be, becomes U+FFFD: Herdr draws nothing at all if one text has it.
export const decode = (raw = "") => {
  try { return text(JSON.parse(`"${raw.replaceAll("\u0001", '\\"').replaceAll("\u0002", "\\\\")}"`)?.replace(/\p{Cs}/gu, "\ufffd")); } catch { return null; }
};

/** The session a terminal shows: undefined when Claude isn't there, null when its files can't be understood. It is
 *  `unsure` if another one may be the terminal's just as well. */
export function pickSession(registry) {
  // `claude -p` run inside the session has the same terminal, but another entrypoint.
  const all = registry.filter((entry) => !text(entry?.entrypoint) || entry.entrypoint === "cli");
  const [entry] = all.filter((entry) => entry?.entrypoint === "cli" && UUID.test(entry.sessionId) && Number.isFinite(entry.startedAt))
    .sort((a, b) => a.startedAt - b.startedAt);
  if (!entry) return all.length ? null : undefined;
  const unsure = all.some((each) => each?.sessionId !== entry.sessionId);
  return { id: entry.sessionId, startedAt: entry.startedAt, status: text(entry.status), ...(unsure && { unsure }) };
}

export function parseList(stdout) {
  const registry = [], rows = new Map(), metas = new Map(), transcripts = new Map();
  const keepNewest = (map, id, file) => { if (!(map.get(id)?.ms > file.ms)) map.set(id, file); };
  for (const line of stdout.split("\n")) {
    const [kind, ...row] = line.split("\t");
    if (kind === "S") {
      const [sessionId, startedAt, entrypoint, status] = row;
      registry.push(row.length ? { sessionId, startedAt: startedAt ? Number(startedAt) : NaN, entrypoint, status } : null);
    } else if (kind === "A") {
      const [path, type, task, model, parent, finished, stopped, worktree, removed] = row;
      rows.set(path, { type: decode(type) ?? "agent", task: decode(task) ?? "", parent: text(parent), model: decode(model), finished: finished === "true", stopped: stopped === "true",
        // The branch of its own worktree, or true if Claude Code removed that, and its name with it.
        worktree: branchName(decode(worktree)) ?? (removed === "true" ? true : null) });
    }
    const [, stamp, size, mtime, inode, path] = /^F ((\d+):(\d+):(\d+)) (.+)$/.exec(line) ?? [];
    if (!path) continue;
    const file = { path, stamp, size: Number(size), inode, ms: mtime * 1000 };
    const meta = META.exec(path), transcript = TRANSCRIPT.exec(path);
    if (meta) keepNewest(metas, meta[1], file);
    else if (transcript) keepNewest(transcripts, transcript[1] ?? "main", file);
  }
  // `fields` is missing for an empty or half-written meta.json.
  for (const file of metas.values()) file.fields = rows.get(file.path);
  return { registry, metas, transcripts };
}

export function parseRead(stdout) {
  const files = new Map(), failed = [];
  for (const line of stdout.split("\n")) {
    const [kind, path, ...rest] = line.split("\t");
    if (kind === "T") {
      const [first, last, odd, tool, file, model, effort, context, compacted] = rest;
      files.set(path, { first: time(first), last: time(last), models: {}, odd: odd === "1", tool: tool ? { name: tool, file: decode(file) } : null,
        reply: model ? { model, effort: text(effort), context: context ? Number(context) : null } : null, compacted: compacted === "1" });
    } else if (kind === "U") {
      const [model, ...counts] = rest;
      const [output, input, cacheRead, cacheWrite] = counts.map(Number);
      files.get(path).models[model] = { output, input, cacheRead, cacheWrite };
    } else if (kind === "E") failed.push(path);
  }
  return { files, failed };
}

/** The listed transcripts that must be read again. The reader reads these and no others, so the rule is here for all of
 *  them. `known` is what refresh() got. */
export function staleFiles({ metas, transcripts }, known) {
  return [...transcripts].filter(([id, { path, stamp, size, inode }]) => {
    const file = known.get(path);
    if (!file || file.stamp === stamp) return !file;
    const growing = file.inode === inode && size >= file.size && !metas.get(id)?.fields?.finished;
    return !(growing && size > BIG && file.recent);
  }).map(([, file]) => file);
}

export class Collector {
  constructor({ reader, now = Date.now }) {
    this.reader = reader;
    this.now = now;
    this.session = "";
    // For Prompts: { session, file }, where `file` is null until the main transcript exists. Null without a session, and
    // `unsure` instead of a file if nobody knows whether it's this terminal's. It isn't in the result, which would then
    // change with every line Claude writes.
    this.transcript = null;
    /** What was typed in the session, for "Your messages". It reads and keeps nothing until it's turned on. */
    this.prompts = new Prompts({ now, ask: reader.messages ? (file, options) => reader.messages(file, options) : null });
    this.failures = 0;
    this.files = new Map(); // path -> { stamp, size, inode, at, data, failures }
    this.agents = new Map(); // id -> the fields used from its meta.json
    this.owed = null; // While the runs have no time for everything: the paths that none of them has read yet.
    /** What the last run left unread: whether something failed, whether the next one can go on with what there was no time
     *  for, from when on a big transcript can be read again, and whether there was no time for the messages. */
    this.left = { failed: false, more: false, big: null, messages: false };
  }

  /** Null when there is nothing new to say: not visible, a run is still going, or this run was dropped. The same
   *  object as the last time when nothing changed. `state` is "ok", "empty" (no subagents), "none" (no Claude in this
   *  terminal), "loading" (there is more than one run can read) or "unreadable". A run that fails repeats the last good
   *  result, up to twice in a row, and so does one that can't read a transcript it read before. One that is loading
   *  repeats it too, if there is one. */
  async collect(terminal, { visible = true } = {}) {
    const started = this.now();
    if (!visible || (this.run && started - this.run.started < RUN_MS)) return null;
    const run = (this.run = { started, asked: this.prompts.begin(this.transcript) });
    let result;
    try { result = await this.read(terminal, run); } catch { result = { state: "unreadable" }; }
    if (this.run !== run) return null; // It took too long, and another run took over.
    this.run = null;
    // Also when something else couldn't be read.
    if (run.transcript !== undefined) {
      this.transcript = run.transcript;
      if (run.asked) this.prompts.take(run.asked, run.transcript, run.messages);
      this.prompts.follow(run.transcript); // At once: a hidden panel won't call readMessages().
    }
    const isGood = Boolean(this.good) && this.good.terminal === terminal && this.good.session === this.session;
    if (result.state === "loading") {
      this.failures = 0;
      if (isGood) return this.result;
      this.good = null;
    } else if (result.state !== "unreadable") {
      this.failures = 0;
      this.good = { terminal, session: this.session };
    } else if (isGood && ++this.failures < FAILURES) {
      return this.result;
    } else {
      this.good = null;
      if (run.transcript === undefined) { // Nobody knows any more which session it is.
        this.transcript = null;
        this.prompts.follow(null);
      }
    }
    const key = JSON.stringify(result);
    if (key !== this.key) { this.key = key; this.result = result; }
    return this.result;
  }

  /** The last result with the branches found since then, as some are looked up apart from the runs. Null if there are no
   *  new ones. It reads nothing. */
  withBranches() {
    const { main, agents } = this.result ?? {}, of = ({ id = "main" }) => this.reader.branches.of(id);
    if (!main || [main, ...agents].every((agent) => agent.branch === of(agent))) return null;
    const now = (agent) => ({ ...agent, branch: of(agent) });
    this.result = { ...this.result, main: now(main), agents: agents.map(now) };
    this.key = JSON.stringify(this.result);
    return this.result;
  }

  /** Turns "Your messages" on or off. True if that is a change. */
  showMessages(on) {
    return this.prompts.turn(on);
  }

  /** Call it after each collect(), without waiting for it: what was typed may take a run of its own. True when `prompts`
   *  may have something new to show. */
  readMessages() {
    return this.prompts.read(this.transcript);
  }

  async read(terminal, run) {
    if (!TERMINAL.test(terminal)) { run.transcript = null; return { state: "none" }; }
    const at = this.now(), { branches } = this.reader;
    const known = new Map([...this.files].map(([path, { stamp, size, inode, at: before }]) => [path, { stamp, size, inode, recent: Math.abs(at - before) < BIG_MS }]));
    const timeLeft = () => Math.min(EXEC_MS, Math.max(1, this.run.started + EXEC_MS - this.now())); // The clock may have gone back.
    this.left = { failed: true, more: false, big: null, messages: false };
    const seen = await this.reader.refresh(terminal, { session: this.session, known, timeLeft, owed: this.owed, messages: run.asked && { due: run.asked.due } });
    const { session, metas, transcripts, fresh, failed, incomplete, unfinished } = seen;
    if (session === null) return { state: "unreadable" };
    if (!session) { this.left.failed = false; run.transcript = null; return { state: "none" }; }
    if (session.id !== this.session) {
      this.session = session.id;
      run.transcript = null; // Until its files are listed. The former session's must not be read for this one.
      this.agents.clear();
      // A subagent keeps its ID, but this may be another Claude in another folder.
      branches.forget("main");
    }
    if (!transcripts) return { state: "unreadable" };
    run.transcript = session.unsure ? { session: session.id, file: null, unsure: true } : { session: session.id, file: transcripts.get("main") ?? null };
    run.messages = seen.messages;
    // Those of a session that was unsure until now weren't asked for.
    const isDue = run.asked ? run.asked.due : this.transcript?.unsure && this.prompts.on && !this.prompts.ask;
    const isMissing = Boolean(isDue && run.transcript.file && !seen.messages);

    const tried = new Set(staleFiles(seen, known).map((file) => file.path));
    const missing = [...transcripts.values()].some(({ path }) => !fresh.has(path) && !this.files.has(path));
    // Whether a run without time for everything got somewhere. Each file counts once until all are read, so this can't go
    // on forever with one that always changes. Then a new round starts.
    const owed = [...tried].filter((path) => !this.owed || this.owed.has(path) || !this.files.has(path));
    const more = Boolean(unfinished) && owed.some((path) => fresh.has(path));
    const rest = owed.filter((path) => !fresh.has(path));
    this.owed = unfinished && rest.length ? new Set(rest) : null;
    const files = new Map();
    for (const { path, stamp, size, inode } of transcripts.values()) {
      const data = fresh.get(path);
      // One that vanished or couldn't be read keeps its data, and its old stamp, so the next run tries again.
      const file = data ? { stamp, size, inode, at, data, failures: 0 } : this.files.get(path);
      if (file && !data && tried.has(path) && (!more || failed.includes(path))) file.failures++;
      if (file) files.set(path, file);
    }
    this.files = files;
    const unread = [...transcripts.values()].filter(({ path, stamp }) => files.get(path)?.stamp !== stamp);
    const waiting = unread.filter(({ path }) => !tried.has(path)).map(({ path }) => files.get(path).at + BIG_MS);
    const isLeft = more ? failed.length > 0 : unread.length > waiting.length;
    this.left = { failed: Boolean(incomplete) || isLeft || [...metas.values()].some(({ fields }) => !fields), more, big: waiting.length ? Math.min(...waiting) : null, messages: isMissing && !unfinished };
    // What was read is kept above, so the next run only has to read the rest.
    if (incomplete || (unfinished && !more) || failed.some((path) => !files.has(path))) return { state: "unreadable" };
    if ([...files.values()].some((file) => file.failures >= FAILURES)) {
      this.good = null; // Its failures were counted here: collect() doesn't have to wait for more.
      return { state: "unreadable" };
    }
    if ([...files.values()].some((file) => file.data.odd)) return { state: "unreadable" };
    if (more && missing) return { state: "loading" };

    const dataOf = (id) => files.get(transcripts.get(id)?.path)?.data ?? EMPTY;
    const agents = [];
    for (const [id, { ms, fields }] of metas) {
      if (fields) {
        const worktree = fields.worktree === true ? this.agents.get(id)?.worktree ?? true : fields.worktree;
        this.agents.set(id, { id, ...fields, worktree });
      }
      const agent = this.agents.get(id); // An empty or half-written file keeps what it said before.
      if (!agent) continue;
      const { odd, first, last, ...data } = dataOf(id);
      // Until it writes its first line, it started when its meta.json did.
      agents.push({ ...agent, first: first ?? ms, last: last ?? ms, ...data });
    }
    if (metas.size && !agents.length) return { state: "unreadable" };
    const { odd, ...main } = dataOf("main");

    // The folder of an agent that ended may be on another branch by now.
    const live = agents.filter((agent) => ["working", "quiet"].includes(statusOf(agent, session.startedAt, at)));
    branches.follow(["main", ...live.map(({ id }) => id)].map((id) => [id, transcripts.get(id)?.path]).filter(([, path]) => path));
    for (const agent of [main, ...agents]) agent.branch = branches.of(agent.id ?? "main");
    return { state: agents.length ? "ok" : "empty", session, main, agents };
  }
}
