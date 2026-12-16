// Turns what the collector found into what the panel draws. No Herdr imports, so Node can test it.

const QUIET_MS = 5 * 60 * 1000;
// A finished agent stays on screen this long, if it's one of its caller's last 3.
const RECENT_MS = 5 * 60 * 1000, RECENT = 3;

/** Never remembered between runs: a finished agent that is resumed goes back to working. */
export function statusOf({ finished, stopped, last }, startedAt, now) {
  if (stopped) return "stopped";
  if (finished) return "done";
  if (last < startedAt) return "stopped"; // Claude was closed while it ran.
  return now - last >= QUIET_MS ? "quiet" : "working";
}

/** How long it ran, or for a quiet agent, how long it has been quiet. */
function timeOf({ first, last }, status, now) {
  if (status === "quiet") return now - last;
  return Math.max(0, (status === "working" ? now : last) - first);
}

/** What the box says about the last reply, and where the agent works. `context` is null after a compaction, until the
 *  next reply. `worktree` is true only for agents that Claude Code gave their own. The collector's is that one's
 *  branch, or true if its name isn't known. */
const about = ({ reply, compacted, model, branch, worktree }) => ({
  model: reply?.model ?? model ?? null, effort: reply?.effort ?? null, context: reply?.context ?? null,
  replied: Boolean(reply), compacted: Boolean(compacted), branch: branch ?? (worktree === true ? null : worktree) ?? null, worktree: Boolean(worktree),
});

/** The main session with its agents below it, each under its caller, oldest first. `data` is the collector's. */
export function buildTree({ session, main, agents }, now) {
  const root = { id: "main", type: "main", task: "", caller: null, ...about(main), tool: main.tool,
    status: session.status === "busy" ? "working" : "idle", ms: Math.max(0, now - session.startedAt), last: main.last, children: [] };
  const nodes = new Map([["main", root]]);
  for (const agent of agents) {
    const status = statusOf(agent, session.startedAt, now);
    nodes.set(agent.id, { id: agent.id, type: agent.type, task: agent.task, caller: agent.parent, ...about(agent), tool: agent.tool,
      status, ms: timeOf(agent, status, now), last: agent.last, children: [] });
  }
  for (const { id } of agents) {
    const node = nodes.get(id);
    if (!nodes.has(node.caller)) node.caller = "main";
    // Agents that call each other in a circle would never reach the main session.
    const seen = new Set([id]);
    for (let at = node.caller; at !== "main" && nodes.has(at); at = nodes.get(at).caller) {
      if (seen.has(at)) { node.caller = "main"; break; }
      seen.add(at);
    }
  }
  for (const { id } of [...agents].sort((a, b) => a.first - b.first || (a.id < b.id ? -1 : 1))) {
    const node = nodes.get(id);
    nodes.get(node.caller).children.push(node);
  }
  return root;
}

const size = (node) => node.children.reduce((sum, child) => sum + size(child), 1);
const isOver = ({ status }) => status === "done" || status === "stopped";
const isLive = (node) => !isOver(node) || node.children.some(isLive);

/** The tree without each caller's older finished agents. One box stands for them: its `folded` counts them
 *  and everything below them. A single one stays, as its box would take the same room. `open` holds the ids of
 *  callers whose box was opened. */
export function foldTree(node, now, open = new Set()) {
  const recent = node.children.filter((child) => isOver(child) && now - child.last < RECENT_MS).sort((a, b) => b.last - a.last).slice(0, RECENT);
  // An agent that called one still running stays, or the running one would have nowhere to hang from.
  const shown = node.children.filter((child) => open.has(node.id) || recent.includes(child) || isLive(child));
  const folded = node.children.reduce((sum, child) => (shown.includes(child) ? sum : sum + size(child)), 0);
  const children = (folded === 1 ? node.children : shown).map((child) => foldTree(child, now, open));
  if (folded > 1) children.push({ id: `done:${node.id}`, caller: node.id, folded, children: [] });
  return { ...node, children };
}

const KINDS = ["output", "input", "cacheRead", "cacheWrite"];

/** Token totals per model, the one with the most output first, each split by agent the same way. */
export function usageByModel({ main, agents }) {
  const totals = new Map();
  for (const { id, type, task, models } of [{ ...main, id: "main", type: "main", task: "" }, ...agents]) {
    for (const [model, tokens] of Object.entries(models)) {
      if (!totals.has(model)) totals.set(model, { model, output: 0, input: 0, cacheRead: 0, cacheWrite: 0, agents: [] });
      const total = totals.get(model);
      for (const kind of KINDS) total[kind] += tokens[kind];
      total.agents.push({ id, type, task, ...tokens });
    }
  }
  const most = (a, b) => b.output - a.output;
  for (const total of totals.values()) total.agents.sort(most);
  return [...totals.values()].sort(most);
}
