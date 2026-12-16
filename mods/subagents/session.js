// What a panel remembers about each terminal it has shown. No Herdr imports, so Node can test it.

const NO_CLAUDE = "No Claude Code session in this tab.", CANT_READ = "Can't read this session.", LOADING = "Loading…";
// Those of Windows that say more than that.
const PROBLEMS = {
  wsl: "The subagents panel doesn't support WSL yet.",
  forbidden: "This PC doesn't allow PowerShell scripts, so the panel can't read Claude Code's files.",
  marked: "Windows blocked one of this panel's files because it was downloaded. To allow only that file:",
};
/** What to do about a problem, for someone who doesn't write code. The mod's folder goes after the first one. */
export const STEPS = {
  marked: [
    "Press Windows+R, paste this folder and press Enter:",
    "Right-click the file reader or reader.ps1 (not reader-mac or reader-windows) and choose Properties.",
    "At the bottom of the General tab, tick Unblock and choose OK.",
    "Close this panel and open it again.",
  ],
};

export class Session {
  /** `terminal` is undefined without a Claude in the tab. `newCollector()` is called for terminals on this machine only,
   *  with the terminal. It may give a word instead, which says why this system can't have one, or undefined if it's too
   *  soon to know. */
  constructor(terminal, newCollector) {
    const remote = terminal?.includes("/");
    const made = terminal && !remote ? newCollector(terminal) : null;
    /** It's too soon for a collector. The next get() of this terminal tries again. */
    this.waiting = made === undefined;
    /** Why nothing can be read: "wsl", or the Windows reader's "forbidden", "marked" or "failed". Null if it can, or if
     *  nobody knows. While it has `data`, that is still good. */
    this.problem = typeof made === "string" ? made : null;
    this.collector = this.problem ? null : made ?? null;
    this.message = remote ? "This Claude runs on another machine, which isn't supported yet." : this.problem ? PROBLEMS[this.problem] : terminal ? LOADING : NO_CLAUDE;
    this.data = null;
    this.readAt = 0;
    this.id = null; // Outlives `data`, so a session that can be read again keeps its selection.
    this.selected = "main";
    this.open = new Set(); // Callers whose "done" box is open.
    this.unreadable = false; // Whether the last result says so.
    this.opened = new Set(); // The IDs of your messages that are shown whole.
    this.showsAll = false; // Whether more than the latest ones are listed.
  }

  /** Turns reading what you typed on or off. Off, its text is dropped. True if that is a change. */
  showMessages(on) {
    const is = this.collector?.showMessages(on) ?? false;
    if (is) this.foldMessages();
    return is;
  }

  foldMessages() {
    this.opened.clear();
    this.showsAll = false;
  }

  /** Takes a result of the collector. */
  take(result) {
    if (result.session && result.session.id !== this.id) {
      this.id = result.session.id;
      this.selected = "main";
      this.open.clear();
      this.foldMessages();
    }
    this.data = result.session ? result : null;
    this.unreadable = result.state === "unreadable";
    this.problem = this.collector?.problem ?? null;
    this.message = result.state === "unreadable" ? PROBLEMS[this.problem] ?? CANT_READ : result.state === "none" ? NO_CLAUDE : result.state === "loading" ? LOADING : null;
  }
}

/** One per terminal, so going back to a Claude doesn't read everything again. */
export class Sessions {
  constructor(newCollector) {
    this.newCollector = newCollector;
    this.all = new Map();
  }

  get(terminal) {
    if (this.all.get(terminal)?.waiting ?? true) this.all.set(terminal, new Session(terminal, this.newCollector));
    return this.all.get(terminal);
  }

  /** The same as a session's, for all of them. */
  showMessages(on) {
    return [...this.all.values()].filter((session) => session.showMessages(on)).length > 0;
  }

  /** Forgets the terminals without a pane. */
  prune(panes) {
    const terminals = new Set(panes.map((each) => each.terminal));
    for (const terminal of this.all.keys()) if (terminal && !terminals.has(terminal)) this.all.delete(terminal);
  }
}
