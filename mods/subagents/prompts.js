// What you typed in a session: the only text of yours the mod takes from a transcript. It stays in memory: here, and in what
// the panel draws of it. It never goes into an error. When to read is decided here, and how is the reader's business. No Herdr imports, so Node can test it.
import { BIG, BIG_MS, EXEC_MS, FAILURES, RUN_MS, decode } from "./collect.js";
import { clock } from "./labels.js";

const LATEST = 5; // Shown before "Show all".
const KEPT = 200; // The scripts give no more than these, so there may be others.
const PREVIEW = 1000; // More characters than fit in two lines of the widest panel.

// Claude Code puts a long paste between two tags with the same ID, and blank lines around them. It hides the tags too.
const PASTE = /<pasted_content id="([0-9a-f]+)">\n([^]*?)\n?<\/pasted_content id="\1">/g;

/** The text as it was typed, safe to draw: without the tags around a paste, and without control characters. */
export function clean(text) {
  const bare = text.replace(PASTE, "$2");
  return (bare === text ? text : bare.replace(/^\n+|\n+$/g, "")).replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "");
}

/** A reader's `P` lines as messages, newest first. docs/reader.md describes them. */
export function parsePrompts(stdout) {
  const messages = [], times = new Map();
  for (const line of stdout.split("\n")) {
    const [type, time, kind, images, long, raw] = line.split("\t");
    if (type !== "P") continue;
    const text = long === "1" ? null : clean(decode(raw) ?? "");
    if (text === "" && images === "0") continue;
    // Nearly always the time alone. It stays the same when there are more messages.
    const same = times.get(time) ?? 0;
    times.set(time, same + 1);
    messages.push({ id: `${time}#${same}`, at: Date.parse(time) || null, kind, images: Number(images), text });
  }
  return messages.reverse();
}

/** The start of a text for its preview, where line breaks and wide gaps would waste the room. */
export const preview = (text) => text.trimStart().slice(0, PREVIEW).replace(/\s+/g, " ").replace(/[\uD800-\uDBFF]$/, "").trimEnd();

/** What the section says: a `message`, or `rows` and the label of the button that shows more or fewer, if it's needed.
 *  A row has a `note` instead of its `start` if it can't open, and its `text` only while it's open. `copied` is the ID of
 *  a button. */
export function history({ collector, message, unreadable, opened, showsAll }, now, copied) {
  const { state = null, messages = [] } = collector?.prompts ?? {};
  if (state === "unreadable" || (!state && unreadable)) return { message: "Can't read your messages." };
  if (state === "empty") return { message: "Nothing typed in this session yet." };
  if (!state) return { message: message ?? "Loading…" };
  const count = messages.length;
  return {
    toggle: count <= LATEST ? "" : showsAll ? `Show last ${LATEST}` : `Show ${count < KEPT ? "all" : "last"} ${count}`,
    // An open one stays when newer ones push it out of the latest.
    rows: messages.filter(({ id }, i) => showsAll || i < LATEST || opened.has(id)).map(({ id, at, kind, images, text }) => {
      const time = clock(at, now), pictures = images > 1 ? `${images} images` : images ? "Image" : "";
      if (!text) return { id, time, pictures: text === null ? pictures : "", note: text === null ? "Too long to show here" : pictures };
      return { id, time, pictures, start: preview(text), text: opened.has(id) ? text : null, isCode: kind !== "message", copied: copied === `copy-${id}` };
    }),
  };
}

export class Prompts {
  /** `ask(file, { timeout })` reads the messages of a transcript in a run of its own, and gives its `P` lines, or null if it
   *  can't. Without it they come with the collector's refreshes, through begin() and take(). */
  constructor({ ask = null, now = Date.now } = {}) {
    this.ask = ask;
    this.now = now;
    this.on = false; // Whether the section is on. Nothing is read or kept while it isn't.
    this.drop();
  }

  /** Turns the section on or off. Off, it forgets all text. True if that is a change. */
  turn(on) {
    if (on === this.on) return false;
    this.on = on;
    this.drop();
    return true;
  }

  /** Forgets all text, and ignores a read that is still going. */
  drop() {
    this.changed = Boolean(this.state); // Whether there is something new to draw since the last read().
    this.session = null;
    this.file = null; // The transcript as it was when `messages` were read.
    this.run = null;
    this.at = 0;
    this.failures = 0;
    this.state = null; // Null until the first answer, then "ok", "empty" (nothing typed yet) or "unreadable".
    this.messages = []; // { id, at, kind, images, text }. `text` is null if it's too long to show, and "" for only images.
  }

  /** Reads the collector's `transcript` if it changed and that takes a run of its own. Call it after each collect(). True
   *  when `state` or `messages` may have changed since the last time. */
  async read(transcript) {
    if (this.on) this.follow(transcript);
    const file = transcript?.file, started = this.now();
    if (!this.on || !this.ask || !file || (this.run && Math.abs(started - this.run.started) < RUN_MS) || !this.isDue(file)) return this.news();
    const run = (this.run = { started });
    let lines = null;
    this.at = started;
    try { lines = await this.ask(file, { timeout: EXEC_MS }); } catch { /* It took too long. */ }
    if (this.run !== run) return false; // The text was dropped, or another read took over.
    this.settle(file, lines);
    return this.news();
  }

  /** For a refresh that brings the messages. Null if it must not, and otherwise what take() wants back. `due` says that
   *  they must be read though the transcript, as it was `last` listed, didn't change. */
  begin(last) {
    if (!this.on || this.ask || (this.failures >= FAILURES && !this.waited)) return null;
    return (this.run = { started: this.now(), due: !last || this.isDue(last) });
  }

  /** What that refresh found: `{ file, lines }`, or nothing if it didn't look. */
  take(run, transcript, found) {
    if (this.run !== run) return; // The text was dropped meanwhile, or another refresh took over.
    this.run = null;
    this.follow(transcript); // It may have found another session.
    if (!found) return;
    this.at = run.started;
    this.settle(found.file, found.lines);
  }

  news() {
    const { changed } = this;
    this.changed = false;
    return changed;
  }

  /** Another session, or none, has nothing of the one before. */
  follow(transcript) {
    if ((transcript?.session ?? null) !== this.session) this.drop();
    if (!transcript) return;
    this.session = transcript.session;
    // A transcript that was there is being moved, so what it said still holds.
    if (transcript.file || this.file || this.run || this.failures || this.state === "empty") return;
    this.state = "empty";
    this.changed = true;
  }

  settle(file, lines) {
    this.run = null;
    this.changed = true;
    if (lines !== null) {
      this.file = file;
      this.failures = 0;
      this.messages = parsePrompts(lines);
      this.state = this.messages.length ? "ok" : "empty";
    } else if (++this.failures >= FAILURES || !this.file) {
      this.file = null;
      this.messages = [];
      this.state = "unreadable";
    }
  }

  get waited() {
    return Math.abs(this.now() - this.at) >= BIG_MS;
  }

  isDue({ path, stamp, size, inode }) {
    const last = this.file;
    if (this.failures) return this.failures < FAILURES || this.waited;
    if (!last || last.path !== path) return true;
    const growing = last.inode === inode && size >= last.size;
    return last.stamp !== stamp && (this.waited || !growing || size <= BIG);
  }
}
