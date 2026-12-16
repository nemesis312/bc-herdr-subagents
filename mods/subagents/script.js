// The shell side of the collector, as text. All knowledge of how Claude Code lays out its files is here and
// in collect.js. The scripts only read, and take every value as a positional argument.

const $ = "$"; // ${$}{x} writes a shell ${x} inside a template literal.

// The system's own tools only: GNU versions installed by the user take other options.
const SETUP = String.raw`PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
export PATH LC_ALL
unset CDPATH # With it, cd may go somewhere else and print where.
# When the time is up, Herdr may stop only the shell. This ends each program it leaves behind: none gets this many
# seconds of CPU before that.
ulimit -t 10 2>/dev/null
cd "$1/.claude" || exit 3
`;

// Reads one JSON object into the fields the scripts use, and returns 0 if it isn't complete.
// Splitting on quotes tells structure from strings, once the quotes that are part of a string are put back.
// macOS's awk gets slower with the square of the length when it replaces or joins text, or takes it one character at a
// time, and a line can have megabytes. So the first two are done to short strings only, and a longer one counts as
// empty: the scripts use none. Characters are taken from pieces of 1,000.
// So text that looks like a token count, fields nested in a tool's input or result, and former sessions
// nested in the registry can't be taken for the real ones.
//   top, plain: strings, and numbers or true/false, of the object itself
//   msg, use: strings of its "message", and numbers of that message's "usage"
//   lastTool, lastFile, results: the message's last tool call, its file, and whether it holds tool results
//   spaced: there is space around the structure, which Claude Code doesn't write today
const SCAN = String.raw`
# Whether the quote after this part belongs to the string: it follows an odd number of backslashes.
function escaped(s,  n, from, count) {
  for (n = length(s); n && substr(s, n, 1) == "\\"; n = from - 1) {
    from = n > 1000 ? n - 999 : 1
    match(substr(s, from, n - from + 1), /\\+$/)
    count += RLENGTH
    if (RSTART > 1) break
  }
  return count % 2
}
function scan(text,  part, where, n, p, q, i, s, v, ch, piece, size, depth, key, kind, name, target) {
  split("", top); split("", plain); split("", msg); split("", use)
  lastTool = lastFile = key = ""; results = spaced = depth = 0
  n = split(text, part, "\"")
  for (p = 1; p <= n; p++) {
    s = part[p]
    if (s != ":" && s != ",") {
      if (s ~ /[ \t\r]/) { gsub(/[ \t\r]/, "", s); spaced = 1 }
      if (match(s, /^:[0-9a-z.]+/)) {
        v = substr(s, 2, RLENGTH - 1)
        if (depth == 1) plain[key] = v
        else if (depth == 3 && where[3] == "usage" && where[2] == "message") use[key] = v
      }
      for (q = 1; q <= length(s); q += 1000) {
        piece = substr(s, q, 1000)
        size = piece ~ /[][{}]/ ? length(piece) : 0
        for (i = 1; i <= size; i++) {
          ch = substr(piece, i, 1)
          if (ch == "{" || ch == "[") {
            where[++depth] = key; key = ""
            if (depth == 4) kind = name = target = ""
          } else if (ch == "}" || ch == "]") {
            if (depth == 4 && kind == "tool_use") { lastTool = name; lastFile = target }
            if (depth == 4 && kind == "tool_result") results = 1
            depth--
          }
        }
      }
    }
    if (p == n) return depth == 0 && text ~ /^[ \t\r]*[{]/
    v = part[++p]
    for (size = length(v); escaped(part[p]) && p < n; size += length(part[p])) {
      p++
      v = size < 10000 ? v "\"" part[p] : ""
    }
    if (p == n) return 0
    if (size > 10000) v = ""
    if (v ~ /\\/) { gsub(/\\\\/, "\002", v); gsub(/\\"/, "\001", v) }
    if (substr(s, length(s)) != ":") { key = v; continue }
    if (depth == 1) top[key] = v
    else if (where[2] != "message") continue
    else if (depth == 2) msg[key] = v
    else if (where[3] != "content") continue
    else if (depth == 4 && key == "type") kind = v
    else if (depth == 4 && key == "name") name = v
    else if (depth == 5 && where[5] == "input" && (key == "file_path" || key == "notebook_path")) target = v
  }
  return 0
}`;

// Only the fields the mod uses. The registry also holds folders, a socket and titles.
const REGISTRY = SCAN + String.raw`
{ text = text $0 }
END {
  if (scan(text)) printf "S\t%s\t%s\t%s\t%s\n", top["sessionId"], plain["startedAt"], top["entrypoint"], top["status"]
  else print "S"
}`;

const METAS = SCAN + String.raw`
function flush() {
  if (path != "" && scan(text))
    printf "A\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", path, top["agentType"], top["description"], top["model"], top["parentAgentId"], plain["finished"], plain["stoppedByUser"], top["worktreeBranch"], plain["worktreeCleanlyRemoved"]
  text = ""
}
FNR == 1 { flush(); path = FILENAME }
{ text = text $0 }
END { flush() }`;

/** Arguments: home, terminal id, and the session id seen last time, or "". Prints:
 *    S <tab> session id, start, entrypoint, status    for each Claude process in that terminal. Only "S" if its file is incomplete
 *    A <tab> path, type, task, model, parent, finished, stopped, worktree branch, worktree removed    for each complete meta.json of the session
 *    F size:mtime:inode path                          for the session's files */
export const LIST = SETUP + String.raw`
cd sessions || exit 3
for f in *.json; do
  pid=${$}{f%.json}
  case $pid in *[!0-9]*) continue;; esac
  # The environment can hold secrets: it stays in this variable, and only the comparison's result is used.
  # ps puts the arguments first, and those can mention any terminal.
  args=$(ps -ww -o command= -p "$pid" 2>/dev/null)
  env=$(ps eww -o command= -p "$pid" 2>/dev/null)
  printf '%s\n' "${$}{env#"$args"}" | tr ' ' '\n' | grep -q -x -F "HC_TERMINAL_ID=$2" || continue
  awk '` + REGISTRY + String.raw`' "$f"
done
[ -n "$3" ] || exit 0
cd ../projects || exit 3
# GNU stat is only there for CI on Linux.
if stat -c %i . >/dev/null 2>&1; then
  files() { stat -c 'F %s:%Y:%i %n' "$@" 2>/dev/null; }
else
  files() { stat -f 'F %z:%m:%i %N' "$@" 2>/dev/null; }
fi
# Project folders start with "-", so every path keeps its "./".
files ./*/"$3".jsonl
for d in ./*/"$3"/subagents; do
  set -- "$d"/agent-*.meta.json
  [ -f "$1" ] || continue
  awk '` + METAS + String.raw`' "$@"
  files "$d"/agent-*
  for m; do
    name=${$}{m##*/}; name=${$}{name%.meta.json}.jsonl
    [ -f "$d/$name" ] && continue
    # After /clear, the transcript of a running subagent stays in the former session's folder.
    for other in "${$}{d%/*/subagents}"/*/subagents/"$name"; do
      [ -f "$other" ] && files "$other"
    done
  done
done
exit 0`;

const FILTER = SCAN + String.raw`
function flush(  id, m, n, list, odd) {
  for (id in model) {
    m = model[id]
    if (!(m in out)) list[++n] = m
    out[m] += o[id]; in_[m] += i_[id]; read[m] += r[id]; made[m] += c[id]
  }
  # Claude Code changed its format if no line has a type, messages have no time, answers have no usage, or
  # there are signs of an answer but no assistant line. Prompts alone are fine: they may have been interrupted.
  odd = (lines && !typed) || (talk && first == "") || (bad && !n) || (answered && !assistant) || loose
  printf "T\t%s\t%s\t%s\t%d\t%s\t%s\t%s\t%s\t%s\t%d\n", path, first, last, odd, tool, file, current, effort, context, compacted
  for (id = 1; id <= n; id++) { m = list[id]; printf "U\t%s\t%s\t%.0f\t%.0f\t%.0f\t%.0f\n", path, m, out[m], in_[m], read[m], made[m] }
}
/^@\t/ {
  path = substr($0, 3)
  first = last = tool = toolId = file = current = effort = context = ""
  lines = typed = talk = bad = answered = assistant = loose = compacted = 0
  split("", model); split("", o); split("", i_); split("", r); split("", c)
  split("", out); split("", in_); split("", read); split("", made)
  next
}
$0 == "@end" { flush(); next }
$0 == "@failed" { printf "E\t%s\n", path; next }
/^[{]/ {
  if (!scan($0)) next # Claude Code is still writing this line.
  lines++
  type = top["type"]
  if (type != "") typed++
  if (spaced) loose = 1
  t = top["timestamp"]
  if (t ~ /^[0-9][0-9:.TZ-]+$/) { if (first == "" || t < first) first = t; if (t > last) last = t }
  if (type == "user" || type == "assistant") talk++
  if ((type == "user" && results) || (msg["role"] == "assistant" && use["output_tokens"] != "")) answered = 1
  if (type == "system" && top["subtype"] == "compact_boundary") { compacted = 1; context = "" }
  if (type != "assistant") next
  assistant++
  id = msg["id"]; m = msg["model"]
  # A message has one line per block, so only another message without a tool call means the tool is over.
  if (lastTool ~ /^[A-Za-z0-9_.:-]+$/) {
    tool = lastTool; toolId = id; file = ""
    if (tool ~ /^(Read|Edit|Write|NotebookEdit)$/) { file = lastFile; sub(/^.*\//, "", file) }
  } else if (id != toolId) tool = file = ""
  if (m == "<synthetic>") next
  if (id == "" || m !~ /^[A-Za-z0-9][^ \t]*$/ || use["output_tokens"] == "") { bad++; next }
  # The last line of a message has its final count.
  model[id] = m; o[id] = use["output_tokens"]; i_[id] = use["input_tokens"]
  r[id] = use["cache_read_input_tokens"]; c[id] = use["cache_creation_input_tokens"]
  current = m; effort = top["effort"]; compacted = 0
  if (effort !~ /^[A-Za-z0-9_-]+$/) effort = ""
  context = sprintf("%.0f", i_[id] + r[id] + c[id] + o[id])
}`;

/** Arguments: home, then transcript paths as LIST printed them. Prints for each:
 *    T <tab> path, first and last timestamp, 1 if its format is not understood, current tool, its file,
 *            the last reply's model, effort and context in tokens, and 1 if it was compacted since
 *    U <tab> path, model, output, input, cache read and cache creation tokens
 *    E <tab> path    instead, if it couldn't be read to the end */
export const READ = SETUP + String.raw`
cd projects || exit 3
shift
# grep says 1 when nothing matched, and more when it couldn't read.
pick() { grep -a "$@"; [ $? -lt 2 ]; }
# The ends give the times. In between, only assistant lines matter. awk alone would take twice as long.
# Without any, look for signs that their type has another name.
transcript() {
  pick -m 1 -F '"timestamp":"' "$1" || return 1
  grep -a -F '"type":"assistant"' "$1"
  case $? in
    0) ;;
    1) pick -F -e '"role":"assistant"' -e '"type":"tool_result"' "$1" || return 1;;
    *) return 1;;
  esac
  # A compaction matters only until the next reply. Looking for both in the whole file would take twice as long,
  # so look further back only when the end has no reply. What follows a compaction has been up to 1.5 MB.
  # A reply that is still being written doesn't count.
  tail -n 5 "$1" | grep -a -F '"type":"assistant"' | grep -q -a -v -e '"model":"<synthetic>"' -e '[^}]$' ||
    tail -c 4194304 "$1" | tail -n +2 | grep -a -F -e '"type":"assistant"' -e '"subtype":"compact_boundary"'
  tail -n 5 "$1" || return 1
}
for f; do
  [ -f "$f" ] || continue
  printf '@\t%s\n' "$f"
  if transcript "$f" 2>/dev/null; then printf '\n@end\n'; else printf '\n@failed\n'; fi
done | awk '` + FILTER + `'`;

// The last folder in a transcript, without JSON's escapes. One with a control character isn't worth supporting.
// The first line may be cut in the middle of a string, and scanning text as if it were structure takes many seconds.
// Text never starts with {", as its quotes are escaped.
const FOLDER = SCAN + String.raw`
/^[{]"/ && scan($0) && top["cwd"] != "" { cwd = top["cwd"] }
END {
  if (cwd ~ /\\/) cwd = ""
  gsub(/\001/, "\"", cwd)
  # Not every awk agrees on what a backslash in a replacement means.
  n = split(cwd, part, "\002")
  for (p = 1; p <= n; p++) printf "%s%s", (p > 1 ? "\\" : ""), part[p]
}`;

/** Arguments: home, then one transcript path as LIST printed it. Prints the branch of the agent's latest folder, or
 *  nothing if it has none, also because it was deleted. Ends with 5 if the transcript doesn't say the folder yet, or is
 *  being moved by /clear, and 4 if it isn't allowed to look.
 *  The folder never leaves this shell, so errors are silenced. It doesn't run git: on a Mac without Apple's developer
 *  tools that opens an install dialog.
 *  macOS may ask the user before a folder is opened, and that waits. So from "cd" on, only the shell itself
 *  touches the folder: there is no other process to leave behind when the time is up. */
export const BRANCH = "exec 2>/dev/null\n" + SETUP + String.raw`
ulimit -t 2 # Its own time limit.
cd projects && [ -f "$2" ] || exit 5
cr=$(printf '\r')
for size in 262144 4194304; do
  dir=$(tail -c $size "$2" | grep -a -F '"cwd":"' | awk '` + FOLDER + String.raw`')
  [ -n "$dir" ] && break
done
case $dir in /*) ;; *) exit 5;; esac
[ -d "$dir" ] || exit 0
cd -P "$dir" || exit 4
dir=${$}{PWD%/}
while :; do
  git=$dir/.git
  if [ -d "$git" ]; then
    [ -x "$git" ] || exit 4
    [ -e "$git/HEAD" ] && break
  elif [ -f "$git" ]; then
    # A worktree or a submodule: the file says where its data is.
    line=
    IFS= read -r line <"$git" || [ -n "$line" ] || exit 4
    line=${$}{line%"$cr"}
    case $line in "gitdir: "?*) git=${$}{line#gitdir: };; *) exit 0;; esac
    case $git in /*) ;; *) git=$dir/$git;; esac
    [ -e "$git" ] || exit 0
    [ -x "$git" ] || exit 4
    break
  fi
  [ -n "$dir" ] || exit 0
  dir=${$}{dir%/*}
done
[ -f "$git/HEAD" ] || exit 0
line=
IFS= read -r line <"$git/HEAD" || [ -n "$line" ] || exit 4
# Where Git keeps branches in another format (reftable), HEAD always says ".invalid".
case $line in
  "ref: refs/heads/.invalid") ;;
  "ref: refs/heads/"?*) printf '%s\n' "${$}{line#ref: refs/heads/}";;
esac
exit 0`;
