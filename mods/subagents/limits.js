// Decides what the Plan limits section says, from the plugin's file and the time. No Herdr imports, so Node can test it.
import { duration } from "./labels.js";

export const FILE = ".claude/plugins/data/bc-plan-limits-bc-herdr-subagents/plan-limits.json"; // In the home folder.
export const INSTALL = "claude plugin install bc-plan-limits --marketplace nemesis312/bc-herdr-subagents";

const FORMAT = 1;
const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const WINDOWS = [["fiveHour", "5-hour window", 5 * HOUR], ["sevenDay", "Weekly", 7 * DAY]];
const WARN = 90;

const INVITE = "Run this in a terminal to see your plan limits here. Then start a new Claude Code session, or type /reload-plugins in an open one.";
const NEXT = "New numbers after Claude's next reply.";
const CHECK = "If this doesn't change, check that the plugin is on.";
const WAITING = { message: "Waiting for Claude's next reply. Accounts without plan limits, such as API keys, stay like this." };
const UNREADABLE = { message: "Can't read the plan limits. Update the plugin or the mod." };

const isNumber = (value) => Number.isFinite(value) && value >= 0;
const isWindow = (value) => value === null || (isNumber(value?.usedPct) && (value.resetsAt === null || isNumber(value.resetsAt)));

/** The file's reading, or null if it isn't one this version understands. */
function parse(text) {
  try {
    const { v, readAt, fiveHour, sevenDay } = JSON.parse(text);
    const isWaiting = readAt === null && fiveHour === null && sevenDay === null;
    return v === FORMAT && (isWaiting || (isNumber(readAt) && isWindow(fiveHour) && isWindow(sevenDay))) ? { readAt, fiveHour, sevenDay } : null;
  } catch {
    return null;
  }
}

/** Like duration, with days: 4d 6h. */
function span(ms) {
  const hours = Math.floor(ms / HOUR), days = Math.floor(hours / 24);
  if (!days) return duration(ms);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}
const ago = (ms) => (ms < MINUTE ? "just now" : `${span(ms)} ago`);

/** One window's bar, or null when there is nothing to say about it. Without a percentage, `used` is null. */
function row(name, length, { usedPct, resetsAt }, readAt, now) {
  // A reset further away than the window is long can't be right.
  const known = resetsAt !== null && resetsAt <= readAt + length + HOUR;
  if (known && resetsAt <= now) return { name, used: null, warn: false, left: `Reset ${ago(now - resetsAt)}. ${NEXT}`, right: "" };
  if (!known && now - readAt >= length) return null;
  // 99.6% isn't used up yet.
  const used = usedPct >= 100 ? 100 : Math.min(99, Math.round(usedPct)), remaining = `${100 - used}% remaining`;
  return {
    name, used, warn: used >= WARN, left: used === 100 ? "Used up" : used >= WARN ? `Nearly used up, ${remaining}` : remaining,
    right: known ? `Resets in ${span(Math.ceil((resetsAt - now) / MINUTE) * MINUTE)}` : "",
  };
}

/** What the section says: a `message`, with the `command` to copy if there is one, or `rows` and a `note` with their age.
 *  `text` is the plugin's file: undefined until it's read, null without one. Claude Code gets the plugin with Git, which
 *  many PCs with Windows (`onWindows`) don't have. */
export function limits(text, time, onWindows = false) {
  if (text === undefined) return { message: "Loading…" };
  if (text === null) return { message: onWindows ? `${INVITE} The command needs Git.` : INVITE, command: INSTALL };
  const reading = parse(text);
  if (!reading) return UNREADABLE;
  const { readAt } = reading;
  // One from the future would look fresh for too long. The plugin replaces it after the next reply.
  if (readAt === null || readAt > time + MINUTE || !(reading.fiveHour || reading.sevenDay)) return WAITING;
  // In whole minutes of the clock, so that the age and the time to reset change together.
  const now = Math.floor(time / MINUTE) * MINUTE;
  const rows = WINDOWS.map(([key, name, length]) => reading[key] && row(name, length, reading[key], readAt, now)).filter(Boolean);
  const over = rows.every(({ used }) => used === null);
  return { rows, note: `Updated ${ago(now - readAt)}`, message: rows.length ? "" : NEXT, hint: over ? CHECK : "" };
}
