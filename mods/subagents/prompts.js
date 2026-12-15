// Reads what you typed in a session: the only text of yours the mod takes from a transcript. It stays in this object, and
// never goes into an error. No Herdr imports, so Node can test it.
import { BIG, BIG_MS, EXEC_MS, FAILURES, RUN_MS, decode } from "./collect.js";
import { PROMPTS } from "./script.js";

// Claude Code puts a long paste between two tags with the same ID, and blank lines around them. It hides the tags too.
const PASTE = /<pasted_content id="([0-9a-f]+)">\n([^]*?)\n?<\/pasted_content id="\1">/g;

/** The text as it was typed, safe to draw: without the tags around a paste, and without control characters. */
export function clean(text) {
  const bare = text.replace(PASTE, "$2");
  return (bare === text ? text : bare.replace(/^\n+|\n+$/g, "")).replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "");
}

/** The script's output as messages, newest first. */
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

export class Prompts {
  constructor({ exec, home, now = Date.now }) {
    this.exec = exec;
    this.home = home;
    this.now = now;
    this.drop();
  }

  /** Forgets all text, and ignores a read that is still going. For when the section is off. */
  drop() {
    this.session = null;
    this.file = null; // The transcript as it was when `messages` were read.
    this.run = null;
    this.at = 0;
    this.failures = 0;
    this.state = null; // Null until the first answer, then "ok", "empty" (nothing typed yet) or "unreadable".
    this.messages = []; // { id, at, kind, images, text }. `text` is null if it's too long to show, and "" for only images.
  }

  /** Reads the collector's `transcript` if it changed. Nothing runs unless this is called. True when `state` or `messages`
   *  may have changed. */
  async read(transcript) {
    const before = this.state;
    if (transcript?.session !== this.session) this.drop();
    if (!transcript) return before !== null;
    const { session, file } = transcript;
    this.session = session;
    if (!file) {
      // One that was there is being moved, so what it said still holds.
      if (!this.file && !this.run && !this.failures) this.state = "empty";
      return this.state !== before;
    }
    const started = this.now();
    if ((this.run && Math.abs(started - this.run.started) < RUN_MS) || !this.isDue(file)) return this.state !== before;
    const run = (this.run = { started });
    this.at = started;
    let messages = null;
    try {
      const { code, stdout } = await this.exec("/bin/sh", ["-c", PROMPTS, "subagents", this.home, file.path], { timeout: EXEC_MS });
      if (code === 0) messages = parsePrompts(stdout);
    } catch { /* It took too long. */ }
    if (this.run !== run) return false; // The text was dropped, or another read took over.
    this.run = null;
    if (messages) {
      this.file = file;
      this.failures = 0;
      this.messages = messages;
      this.state = messages.length ? "ok" : "empty";
    } else if (++this.failures >= FAILURES || !this.file) {
      this.file = null;
      this.messages = [];
      this.state = "unreadable";
    }
    return true;
  }

  isDue({ path, stamp, size, inode }) {
    const last = this.file, waited = Math.abs(this.now() - this.at) >= BIG_MS;
    if (this.failures) return this.failures < FAILURES || waited;
    if (!last || last.path !== path) return true;
    const growing = last.inode === inode && size >= last.size;
    return last.stamp !== stamp && (waited || !growing || size <= BIG);
  }
}
