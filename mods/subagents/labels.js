// Names, times and numbers as the panel writes them. No Herdr imports, so Node can test it.

// Where a capital first letter isn't enough.
const SPELLING = new Map(Object.entries({ api: "API", claude: "Claude agent", dba: "DBA", devops: "DevOps", dotnet: ".NET", ios: "iOS", macos: "macOS", nextjs: "Next.js", po: "PO", qa: "QA", ui: "UI", ux: "UX" }));
const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);

/** "bc-agent-go-dev:go" is "Go", and "general-purpose" is "General purpose". */
export function agentName(type) {
  if (type === "main") return "Claude";
  const words = type.split(":").pop().split(/[-_\s]+/).filter(Boolean);
  return words.map((word, i) => SPELLING.get(word.toLowerCase()) ?? (i ? word : capital(word))).join(" ") || type;
}

/** Two letters for an agent's badge: one per word, or the first two of a single word. */
export function initials(name) {
  const words = name.split(/\s+/).map((word) => [...word.replace(/[^\p{L}\p{N}]/gu, "")]).filter((word) => word.length);
  const letters = words.length > 1 ? [words[0][0], words[1][0]] : (words[0] ?? ["?"]).slice(0, 2);
  return letters.join("").toUpperCase();
}

const ALIASES = ["opus", "sonnet", "haiku", "fable"]; // What an agent is asked to run on, until a reply says which version it was.

/** "claude-opus-5-5" is { name: "Opus 5.5", family: "opus" }. A model that isn't named that way keeps its own name. */
export function modelLabel(id) {
  if (ALIASES.includes(id)) return { name: capital(id), family: id };
  const now = /^claude-([a-z]+)(?:-(\d{1,2}))?(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  const before = /^claude-(\d)(?:-(\d{1,2}))?-([a-z]+)(?:-\d{8})?$/.exec(id); // claude-3-5-sonnet-20241022
  const [family, major, minor] = now ? now.slice(1) : before ? [before[3], before[1], before[2]] : [];
  if (!family) return { name: id, family: null };
  return { name: [capital(family), [major, minor].filter(Boolean).join(".")].filter(Boolean).join(" "), family };
}

/** 42s, 3m, 2h 5m. With `exact`, also the seconds of the minutes: 10m 30s. */
export function duration(ms, exact = false) {
  const seconds = Math.floor(ms / 1000), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  if (!minutes) return `${seconds}s`;
  if (hours) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return exact && seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
}

/** "14:05" today, and "Dec 5, 14:05" on any other day. Nothing for a time that isn't known. */
export function clock(at, now) {
  if (!at) return "";
  const date = new Date(at), day = date.toDateString(), time = [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  return day === new Date(now).toDateString() ? time : `${day.slice(4, 10).replace(" 0", " ")}, ${time}`;
}

/** 950, 1.2k, 340k, 2.1M. */
export function tokens(count) {
  if (count < 1000) return String(count);
  const [value, unit] = count < 999500 ? [count / 1000, "k"] : [count / 1e6, "M"];
  return (value < 99.95 ? value.toFixed(1) : Math.round(value)) + unit;
}

/** "CTX 950", "CTX 38k", "CTX 1.2M": how full an agent's context is. Nothing when that isn't known. */
export function contextText(count) {
  if (!count) return "";
  return `CTX ${count < 1000 ? count : count < 999500 ? `${Math.round(count / 1000)}k` : `${(count / 1e6).toFixed(1)}M`}`;
}

/** A finished agent isn't waiting, and a compaction means there has been a reply. */
const isWaiting = ({ status, replied, compacted }) => !replied && !compacted && status !== "done" && status !== "stopped";

/** A box's line about the last reply: "Sonnet 5.5 · high" and " · CTX 129k", apart because only the first is cut when
 *  they don't fit. What isn't known is left out. */
export function replyText(node) {
  const model = node.model ? modelLabel(node.model).name : "", context = contextText(node.context);
  if (isWaiting(node)) return { start: model ? `${model} · waiting for first reply` : "Waiting for first reply", end: "" };
  const start = [model, node.effort].filter(Boolean).join(" · ");
  return { start, end: start && context ? ` · ${context}` : context };
}

/** The same in the details row, after the model: effort, branch and context. The branch is a { name, worktree }, where the
 *  name is null if only the worktree is known. */
export const replyFacts = (node) => [
  isWaiting(node) ? "Effort after the first reply" : node.effort && `Effort ${node.effort}`, branchOf(node), contextText(node.context),
].filter(Boolean);

export const branchOf = ({ branch, worktree }) => (branch || worktree ? { name: branch, worktree } : null);

/** "Edit main.go", "Bash", or "bc-board: get_story" for a tool of an MCP server. */
export const toolText = ({ name, file }) => [name.replace(/^mcp__(.+?)__/, "$1: "), file].filter(Boolean).join(" ");

/** The status line of a box. A running time has no seconds after its first minute, so the window isn't redrawn for them. */
export function statusText({ id, status, ms, tool }) {
  const doing = tool ? ` · ${toolText(tool)}` : "";
  if (id === "main") return status === "working" ? `Working${doing}` : "Idle"; // Its time is how long Claude has been open.
  if (status === "working") return `Working ${duration(ms)}${doing}`;
  if (status === "quiet") return `Quiet ${duration(ms)}${doing}`;
  return `${status === "done" ? "Done in" : "Stopped after"} ${duration(ms, true)}`;
}
