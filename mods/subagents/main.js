// The subagents of the Claude Code session in one tab. A pane gets props {tab}; opened as an overlay (mod.open), it
// only opens or closes that pane.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, home, panes, props, readTextFile, run, setShared, settings, shared, terminals, theme, watchFolder, window } from "herdr";
import { usageBars } from "./bars.js";
import { chart, details } from "./chart.js";
import { Collector } from "./collect.js";
import { head, textButton } from "./head.js";
import { drawHistory } from "./history.js";
import { agentName, branchOf, initials, modelLabel, replyFacts, replyText, statusText, tokens, toolText } from "./labels.js";
import { FILE, limits } from "./limits.js";
import { buildTree, foldTree, usageByModel } from "./model.js";
import { place, scrollsWhole } from "./place.js";
import { copyBox, plan } from "./plan.js";
import { history } from "./prompts.js";
import { MacReader } from "./reader-mac.js";
import { WindowsReader } from "./reader-windows.js";
import { readSections } from "./sections.js";
import { STEPS, Sessions } from "./session.js";
import { settingsButton, settingsList } from "./settings.js";
import { findClaude, findTab, toggleSteps } from "./tabs.js";
import { usage } from "./usage.js";
import { Pace, Watch, processesOf, systemOf } from "./watch.js";

const REFRESH_MS = 2000;
const SECTIONS = "subagents.sections"; // Where Herdr keeps them, for every panel.

/** The sections of every panel. Settings that can't be read are like none. */
function savedSections() {
  try { return readSections(shared(SECTIONS)); } catch { return readSections(); }
}
const isOn = (id, sections = savedSections()) => sections.some((each) => each.id === id && each.on);
// Also true when the clock has gone back: the time would otherwise stay in the future, and nothing would be read until then.
const isDue = (at) => Math.abs(Date.now() - at) >= REFRESH_MS;
const flat = (node) => [node, ...node.children.flatMap(flat)];
/** What reads a terminal's session, or "wsl" if Herdr works there. On Windows it's a Pace, which also says when to read.
 *  Undefined while there is no window, as only that knows the system. */
function newCollector(terminal) {
  if (!window()) return undefined;
  const system = systemOf(window(), settings());
  if (system === "wsl") return system;
  const processes = () => processesOf(terminal, terminals());
  if (!system) return new Collector({ reader: new MacReader({ exec, home: home(), pids: processes }) });
  return new Pace({ processes, collector: new Collector({ reader: new WindowsReader({ exec, script: `${appHome()}/mods/subagents/reader.ps1`, pids: processes }) }) });
}
/** The mod's folder, as Windows' Run box takes it. Without the person's name where that is possible, as screens are shared. */
function modFolder() {
  const [at, user] = [`${appHome()}/mods/subagents`, `${home()}/`].map((path) => path.replaceAll("/", "\\"));
  return at.toLowerCase().startsWith(user.toLowerCase()) ? `%USERPROFILE%\\${at.slice(user.length)}` : at;
}
const modelOf = (id) => (id ? modelLabel(id) : { name: "Model not known yet", family: null });

export default class Subagents extends View {
  init(_props, cx) {
    const { tab, overlay } = props() ?? {}; // init's own argument doesn't carry them.
    this.overlay = overlay;
    if (overlay) {
      for (const [command, args] of toggleSteps(focused(), panes())) run(command, args);
      closeOverlay(overlay);
      return;
    }
    this.tab = tab;
    this.sessions = new Sessions(newCollector);
    // Only followed on Windows, for the sessions read there.
    this.watch = new Watch({ watch: watchFolder, folders: { sessions: `${home()}/.claude/sessions`, projects: `${home()}/.claude/projects` },
      paces: () => [...this.sessions.all.values()].map(({ collector }) => collector).filter((each) => each instanceof Pace) });
    this.terminal = null; // Nothing looked up yet. Without a Claude it becomes undefined.
    this.session = { message: "Loading…", open: new Set() };
    this.limits = { at: 0, reading: false, text: undefined }; // `text` is what limits() takes.
    this.copied = null; // The last click on a Copy button, as { id }. It has no text, which may be one of your messages.
    this.settingsOpen = false;
    this.above = this.below = 0; // The heights of what is drawn above and below the chart.
    if (checking()) return;
    this.refresh(cx);
    // Looks for another Claude more often than it reads files.
    cx.timer.every(500, (cx) => this.refresh(cx));
  }

  refresh(cx) {
    // Also while it's hidden, as another panel may have turned them off, and then no text may stay here.
    if (this.sessions.showMessages(isOn("messages"))) this.update(cx);
    const all = panes(), tab = findTab(this.tab, all);
    this.sessions.prune(all); // Also what was typed there.
    if (this.terminal && !this.sessions.all.has(this.terminal)) {
      this.terminal = undefined;
      this.session = this.sessions.get();
      this.update(cx);
    }
    if (this.isHidden()) return this.watch.stop();
    this.readLimits(cx);
    // With the keyboard on this panel, it's still the last Claude shown.
    const pane = findClaude(tab, all, this.terminal), terminal = pane?.terminal;
    // Claude puts its task in the terminal's title, after a spinner.
    this.title = pane?.title.replace(/^[^\p{L}\p{N}]+/u, "") ?? "";
    if (terminal !== this.terminal || this.session.waiting) {
      this.terminal = terminal;
      this.session = this.sessions.get(terminal);
      this.update(cx);
    }
    const { session } = this;
    if (!this.isTime(session, cx)) return;
    cx.spawn(async (cx) => {
      const result = await session.collector.collect(terminal);
      if (!result || this.closed) return; // Nothing new.
      session.take(result);
      if (session !== this.session) return;
      // It may have been hidden meanwhile. What another session said is dropped at once, and the rest takes a while.
      const news = this.isHidden() ? false : session.collector.readMessages();
      this.update(cx);
      if (await news && !this.closed) this.update(cx);
    });
  }

  isHidden() {
    const tab = findTab(this.tab, panes());
    return window()?.visible === false || Boolean(tab && focused()?.tab !== tab);
  }

  /** Whether to read a session now: every 2 seconds, or on Windows when something changed. */
  isTime(session, cx) {
    const { collector } = session, due = isDue(session.readAt);
    if (due) session.readAt = Date.now();
    if (!(collector instanceof Pace)) {
      this.watch.stop();
      return Boolean(collector) && due;
    }
    const found = collector.withBranches(); // Some are looked up apart, and end after the run that asked for them.
    if (found) session.take(found);
    if (due || found) this.update(cx); // The time alone changes what it says, with nothing read.
    return this.watch.isDue(collector, (job) => cx.spawn(job));
  }

  close() {
    this.closed = true;
    this.watch?.stop(); // An overlay has none.
  }

  /** Needs no session. The time alone changes what the section says, so it may redraw when the file is the same. */
  readLimits(cx) {
    const { limits } = this;
    if (limits.reading || !isDue(limits.at) || !isOn("limits")) return;
    limits.at = Date.now();
    limits.reading = true;
    cx.spawn(async (cx) => {
      limits.text = await readTextFile(`${home()}/${FILE}`).catch(() => ""); // One that can't be read is like a damaged one.
      limits.reading = false;
      this.update(cx);
    });
  }

  copy(id, text, cx) {
    cx.write_to_clipboard(text);
    const click = (this.copied = { id });
    this.update(cx);
    cx.timer.after(REFRESH_MS, (cx) => {
      if (this.copied !== click) return; // A later click has its own time.
      this.copied = null;
      this.update(cx);
    });
  }

  /** Redraws only when something on screen changes, because it redraws the whole window. */
  update(cx) {
    if (this.look()) cx.notify();
  }

  /** Works out what the panel draws. True when that changed. */
  look() {
    if (!this.size) return false;
    const { data, message, problem } = this.session, { zoom } = settings();
    const width = this.size.width / zoom, height = this.size.height / zoom;
    const sections = savedSections(), shows = (id) => isOn(id, sections);
    this.sessions.showMessages(shows("messages"));
    // Sections that are off are left out, so they never cause a redraw.
    const agents = shows("agents") ? (data ? this.describe(data) : { message, problem, ...this.help(problem) }) : null;
    // Without a chart it always scrolls, which says nothing about the room for one. It does with your messages too: opening
    // one would otherwise stretch the chart above it, and move the message away.
    const was = Boolean(this.view?.agents?.tree) && !this.view.messages && this.view.whole;
    const view = {
      width, sections, agents,
      settingsOpen: this.settingsOpen,
      limits: shows("limits") ? { ...limits(this.limits.text, Date.now(), systemOf(window(), settings()) !== null), copied: this.copied?.id === "copy-install" } : null,
      usage: shows("usage") ? { bars: usageBars(data ? this.models(data) : [], width), none: data ? "No tokens yet" : "No tokens to show" } : null,
      messages: shows("messages") ? history(this.session, Date.now(), this.copied?.id) : null,
      whole: shows("messages") || scrollsWhole(height, this.above + this.below, agents?.tree ? place(agents.tree, width).height : 0, was),
    };
    const key = JSON.stringify(view);
    if (key === this.key) return false;
    this.key = key;
    this.view = view;
    return true;
  }

  /** How to solve a problem that the person can. */
  help(problem) {
    if (!STEPS[problem]) return {};
    const folder = modFolder();
    return { steps: STEPS[problem], folder, copied: this.copied?.id === "copy-folder" };
  }

  models(data) {
    return usageByModel(data).map(({ model, output, agents }) => ({
      ...modelLabel(model), output, agents: agents.map((agent) => ({ id: agent.id, name: agentName(agent.type), output: agent.output })),
    }));
  }

  /** Everything the Agents section draws, with numbers as the text they become. */
  describe(data) {
    const now = Date.now(), root = buildTree(data, now), all = flat(root), byId = new Map(all.map((node) => [node.id, node]));
    root.task = this.title;
    const box = (node) => {
      const name = agentName(node.type);
      return { name, initials: initials(name), family: modelOf(node.model).family, task: node.task, status: node.status, text: statusText(node),
        reply: replyText(node), branch: branchOf(node) };
    };
    const draw = (node) => ({ id: node.id, caller: node.caller, folded: node.folded, ...(node.folded ? {} : box(node)), children: node.children.map(draw) });

    const node = byId.get(this.session.selected) ?? root;
    const spent = Object.values((node === root ? data.main : data.agents.find((agent) => agent.id === node.id)).models);
    const sum = (...kinds) => tokens(spent.reduce((total, model) => total + kinds.reduce((part, kind) => part + model[kind], 0), 0));
    const count = (status) => all.filter((each) => each !== root && each.status === status).length;
    return {
      tree: draw(foldTree(root, now, this.session.open)),
      counts: ["working", "quiet", "done", "stopped"].filter(count).map((status) => `${count(status)} ${status}`).join(", "),
      selected: {
        id: node.id, name: agentName(node.type), task: node.task,
        facts: [
          node === root ? "Main session" : `Called by ${agentName(byId.get(node.caller).type)}`,
          modelOf(node.model).name,
          ...replyFacts(node),
          `${sum("output")} tokens out`, `${sum("input")} in`, `${sum("cacheRead", "cacheWrite")} cache`,
          statusText({ ...node, tool: null }),
          node.tool && (node.status === "working" || node.status === "quiet") && `Now: ${toolText(node.tool)}`,
        ].filter(Boolean),
      },
      canFold: this.session.open.size > 0,
    };
  }

  click(node, cx) {
    if (node.folded) this.session.open.add(node.caller);
    else this.session.selected = node.id;
    this.update(cx);
  }

  foldDone(cx) {
    this.session.open.clear();
    this.update(cx);
  }

  openMessage(id, cx) {
    const { opened } = this.session;
    if (!opened.delete(id)) opened.add(id);
    this.update(cx);
  }

  toggleMessages(cx) {
    const { session } = this;
    if (session.showsAll) session.foldMessages();
    else session.showsAll = true;
    this.update(cx);
  }

  toggleSettings(cx) {
    this.settingsOpen = !this.settingsOpen;
    this.update(cx);
  }

  /** Saves what `fn` makes of the sections. Herdr then draws every panel again, this one too. */
  change(fn) {
    const now = savedSections(), next = fn(now);
    if (next !== now) setShared(SECTIONS, next);
  }

  render() {
    if (this.overlay) return div();
    this.look(); // Another panel may have changed the sections.
    const t = theme(), font = settings().font_family ?? "JetBrains Mono", { view } = this;
    // Sizes are in window pixels. A new zoom changes these two, so they are measured again.
    const measured = (set) => (size, cx) => { set(size.height / settings().zoom); this.update(cx); };
    const root = v_flex().id("subagents").size_full().min_h(0).overflow_hidden().bg(t.surface).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => {
        this.size = size; // Still in window pixels: a new zoom doesn't change it, so nothing would measure it again.
        this.update(cx);
      });
    if (!view) return root;

    const { agents, settingsOpen } = view, shown = view.sections.filter((each) => each.on).map((each) => each.id);
    const button = settingsButton(settingsOpen, t, (_event, cx) => this.toggleSettings(cx));
    const draw = {
      agents: (last) => this.agentsHead(agents, view.width, t, last),
      limits: (last) => plan(view.limits, view.width, t, font, last, (...click) => this.copy(...click)),
      usage: (last) => usage(view.usage, t, last),
      messages: (last) => drawHistory(view.messages, t, font, last, {
        onOpen: (id, cx) => this.openMessage(id, cx), onToggle: (cx) => this.toggleMessages(cx), onCopy: (...click) => this.copy(...click),
      }),
    };
    // The button is at the top, whatever comes first there.
    const drawn = shown.map((id, i) => draw[id](i || settingsOpen ? [] : [button]).when(i > 0, (el) => el.border_t(1).border_color(t.border)));
    const split = agents ? shown.indexOf("agents") + 1 : shown.length;
    return root.child(v_flex().id("subagents-body").flex_1().min_h(0).when(view.whole, (el) => el.overflow_y_scrollbar())
      .child(v_flex().id("above").flex_none().on_size_change(measured((height) => { this.above = height; }))
        .when(settingsOpen, (el) => el.child(settingsList(view.sections, t, button, (fn) => this.change(fn))))
        .when(!shown.length, (el) => el.child(h_flex().h(36).px(12).gap(12).items_center()
          .child(div().flex_1().min_w(0).text_color(t.muted).child("All sections are off. Turn one on in settings."))
          .when(!settingsOpen, (el) => el.child(button))))
        .children(drawn.slice(0, split)))
      .when(Boolean(agents?.tree), (el) => el.child(chart(agents, view.width, t, !view.whole, (node, cx) => this.click(node, cx))))
      .child(v_flex().id("below").flex_none().on_size_change(measured((height) => { this.below = height; }))
        .when(Boolean(agents?.tree), (el) => el.child(details(agents.selected, t)))
        .children(drawn.slice(split))));
  }

  /** The Agents section without its chart and details, which need their own place to scroll. */
  agentsHead({ message, steps = [], folder, copied, counts, canFold }, width, t, last) {
    if (message) return v_flex().flex_none().pb(12).child(head("Agents", "", t, last)).child(div().px(12).py(4).text_color(t.dim).child(message))
      .children(steps.map((step, i) => v_flex().px(12).py(4)
        .child(h_flex().items_start().gap(8).child(div().flex_none().text_color(t.muted).child(`${i + 1}.`)).child(div().flex_1().min_w(0).child(step)))
        .when(i === 0, (el) => el.child(copyBox("copy-folder", folder, copied, width, t, settings().font_family ?? "JetBrains Mono", (...click) => this.copy(...click))))));
    return v_flex().flex_none().child(head("Agents", counts || "No subagents yet", t,
      [...(canFold ? [textButton("fold-done", "Fold done", t, (_event, cx) => this.foldDone(cx))] : []), ...last]));
  }
}
