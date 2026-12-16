// What a panel remembers about each terminal it has shown. No Herdr imports, so Node can test it.

const NO_CLAUDE = "No Claude Code session in this tab.", CANT_READ = "Can't read this session.";

export class Session {
  /** `terminal` is undefined without a Claude in the tab. `newCollector()` is called for terminals on this machine only,
   *  with the terminal. It may give a word instead, which says why this system can't have one. */
  constructor(terminal, newCollector) {
    const remote = terminal?.includes("/");
    const made = terminal && !remote ? newCollector(terminal) : null;
    /** Why nothing can be read: "wsl", or the Windows reader's "forbidden", "marked" or "failed". Null if it can, or if
     *  nobody knows. While it has `data`, that is still good. */
    this.problem = typeof made === "string" ? made : null;
    this.collector = this.problem ? null : made;
    this.message = remote ? "This Claude runs on another machine, which isn't supported yet." : this.problem ? CANT_READ : terminal ? "Loading…" : NO_CLAUDE;
    this.data = null;
    this.readAt = 0;
    this.id = null; // Outlives `data`, so a session that can be read again keeps its selection.
    this.selected = "main";
    this.open = new Set(); // Callers whose "done" box is open.
  }

  /** Takes a result of the collector. */
  take(result) {
    if (result.session && result.session.id !== this.id) {
      this.id = result.session.id;
      this.selected = "main";
      this.open.clear();
    }
    this.data = result.session ? result : null;
    this.problem = this.collector?.problem ?? null;
    this.message = result.state === "unreadable" ? CANT_READ : result.state === "none" ? NO_CLAUDE : null;
  }
}

/** One per terminal, so going back to a Claude doesn't read everything again. */
export class Sessions {
  constructor(newCollector) {
    this.newCollector = newCollector;
    this.all = new Map();
  }

  get(terminal) {
    if (!this.all.has(terminal)) this.all.set(terminal, new Session(terminal, this.newCollector));
    return this.all.get(terminal);
  }

  /** Forgets the terminals without a pane. */
  prune(panes) {
    const terminals = new Set(panes.map((each) => each.terminal));
    for (const terminal of this.all.keys()) if (terminal && !terminals.has(terminal)) this.all.delete(terminal);
  }
}
