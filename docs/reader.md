# The reader

A reader gets what the panel needs out of Claude Code's files. Each system has its own, and the rest of the mod doesn't know which one it has. The macOS reader is `mods/subagents/reader-mac.js`, with its scripts in `script.js`. The Windows one is `reader-windows.js`, which runs `reader.ps1`.

This page is the contract between a reader and the collector (`collect.js`). `test/lines.test.js` compares the lines with those of a real run.

## The object

```js
reader.refresh(terminal, { session, known, timeLeft })
  // -> { session, metas, transcripts, fresh, failed, incomplete }
reader.branches // { follow(live), of(id), forget(id) }
```

The collector calls `refresh` at most once per refresh, and never twice at a time unless one takes over 10 s. How many programs it runs is the reader's business.

It gets:

| | |
|---|---|
| `terminal` | Herdr's ID of the terminal, already validated. How to find the Claude in it is the reader's business |
| `session` | The session ID of the last refresh, or `""` |
| `known` | For each transcript already read, by path: `{ stamp, size, inode, recent }`. `recent` is true if it was read less than 10 s ago |
| `timeLeft()` | Milliseconds until this refresh must be over. It is the `timeout` of each run |

It gives:

| | |
|---|---|
| `session` | What `pickSession()` says about the `S` lines: the session, `undefined` if there is no Claude, or `null` if its file can't be understood. In the last two cases nothing else is needed |
| `metas`, `transcripts` | What `parseList()` makes of the `A` and `F` lines **of that session**, also right after `/clear`. Without `transcripts`, the session is known but its files couldn't be listed |
| `fresh`, `failed` | What `parseRead()` makes of the `T`, `U` and `E` lines, for exactly the transcripts that `staleFiles()` picks |
| `incomplete` | True if a run failed and others didn't. What they read is kept |

It rejects if nothing could be read. Every complete `meta.json` has its `fields` each time: a reader that doesn't read unchanged ones again must remember what they said.

`branches` never holds up a refresh. `follow(live)` gets `[id, transcript path]` of every agent whose branch may change, the main session being `main`, and returns at once. `of(id)` is the last branch seen, or null. `forget("main")` is called when the session changes. When to look is the reader's business: `Branches` in `branches.js` is for folders that are asked about separately.

### How one run per refresh fits (Windows)

```js
new WindowsReader({ exec, home, script, pids })
reader.problem // null, "forbidden", "marked" or "failed"
```

`script` is the full path of `reader.ps1`. `pids(terminal)` gives `{ foreground, own }`: the terminal's process in front, and the one Herdr started. Either may be missing. Without both there is no Claude, and nothing runs.

- The script finds the session, lists it, applies the rule of `staleFiles()` and prints all the lines at once. `parseList` and `parseRead` each skip the other's lines, so both take the whole output.
- It looks first at the process in front. Only if that isn't a session with entrypoint `cli`, it goes up from every Claude to the terminal's own process, and then it picks by the rule of `pickSession()`: of the complete `S` lines with entrypoint `cli`, a valid ID and a start, the one that started first.
- The reader remembers what each `meta.json` said, with its stamp, and the script prints an `A` line only for those that changed. One changed in the last 2 seconds is read again, as its time is in whole seconds.
- `follow()` only notes who to ask about. The next run looks them up, if 30 s have passed. A transcript that is new to the script is looked up in the same run, so the first one already has the branches.
- What the script needs to know goes in its command line, as `reader.ps1` describes: the stamps, whether an agent had finished, and whose branch is due. Herdr's `exec` has no standard input, and Windows stops at 32,767 characters. 300 agents take about 23,200. What doesn't fit, from some 400 agents on, is left out and read again each time: slower, but never wrong. No file is written.
- If there isn't time for every transcript, it reads the smallest ones and prints `I`. The next run goes on.

`problem` says why the last run couldn't read anything:

| | |
|---|---|
| `null` | It could, or Claude Code's folder isn't there |
| `"forbidden"` | This PC doesn't allow scripts: a policy forbids them, or restricts PowerShell |
| `"marked"` | Windows marked `reader.ps1` as downloaded |
| `"failed"` | Anything else, such as no answer in time |

Error messages are translated, so it doesn't look at them. After a run that failed, a second one asks for the policy and the file's mark. It is a single command, which Windows allows where it doesn't allow script files.

`staleFiles()` as a rule: read a transcript if it isn't in `known`, or if its stamp changed. But wait if it's over 20,000,000 bytes, `recent`, has the same identity, isn't smaller than before and its agent hasn't finished.

## When it runs on Windows

On macOS the panel refreshes every 2 seconds. On Windows `watch.js` decides, because each refresh starts PowerShell. `Watch` follows Claude Code's `sessions` and `projects` folders with Herdr's `watchFolder()` while the panel can be seen. `Pace` wraps the collector of one terminal and says when it's time. The panel asks twice a second, and nothing runs unless one of these is true:

| It runs when | |
|---|---|
| The panel is shown, or a folder that couldn't be watched now can | Something may have changed meanwhile |
| A file of this session changed in `projects` | Found by the session's ID, or by an agent's, as a running agent's transcript stays in the old session after `/clear` |
| A file changed in `sessions` | Only the one of this terminal, or one that may be: a Claude behind a second shell has a number that only a run can place. Never that of another Herdr terminal |
| The terminal's processes changed | |
| A branch is due | Every 30 s while Claude is busy or an agent shows as working |
| 60 s passed since the last run started | In case a change was missed. The folders are then watched anew too, as a watch can die without a word |
| The last run failed | Twice more. After that, only for the reasons above, and if `problem` says why, only once a minute or when the panel is shown |

Whatever the reason, it first rests twice what the last run took, and at least 1 s. The reader therefore takes at most a third of the time, on any PC:

| A run takes | A change shows within | Typically |
|---|---|---|
| 0.4 s, the estimate for the PC that was measured | 1.8 s | 1.1 s |
| 0.9 s, GitHub's | 3.8 s | 2.4 s |
| 3 s | 12 s | 7.5 s |

These come from the made-up PC of `watch.test.js`, with Claude writing 10 times a second. A run that hangs is stopped after 9.5 s, and then rests 19.

A transcript over 20 MB is read every 10 s. A change in it starts a run only once those have passed, so it shows up to 10 s later plus the run. The collector says in `left` what its last run couldn't read: whether something failed, and when a big transcript's time comes. That is how its last change is never left out.

Times, and an agent that becomes quiet, only need the panel to draw again, which it does every 2 s.

## The lines

UTF-8 without a byte order mark. Every line ends with a line feed alone (`\n`): a carriage return would become part of the last field. Fields are separated by one tab, and an empty field means not known. The type of line comes first. Lines of types not listed here are ignored. Numbers have digits only, with no sign, separators or exponent.

```
S  session ID, start, entrypoint, status
A  path, type, task, model, parent, finished, stopped, worktree branch
F size:mtime:identity path
T  path, first, last, odd, tool, file, model, effort, context, compacted
U  path, model, output, input, cache read, cache creation
E  path
B  path, code, branch
I
```

`F` is the exception: it has spaces instead of tabs, and the path is the rest of the line.

**S**: one for each Claude process in the terminal, from `sessions/<pid>.json`. If one is enough to know the session, the others may be missing. `start` is `startedAt`, in milliseconds since 1970. An `S` alone means that the file is incomplete or isn't a JSON object.

**A**: one for each complete `agent-*.meta.json` of the session, or only for those that changed if the reader remembers the rest. The fields are `agentType`, `description`, `model`, `parentAgentId`, `finished`, `stoppedByUser` and `worktreeBranch`. `finished` and `stopped` are `true`, `false` or empty. One that is empty or half-written has its `F` line but no `A`.

**F**: one for each of the session's files:

- `./<project>/<session>.jsonl`, in any project.
- `./<project>/<session>/subagents/agent-*`, both `.meta.json` and `.jsonl`.
- For a `meta.json` without its transcript next to it, the ones with the same name in `./<project>/*/subagents/`. After `/clear`, a running agent's transcript stays there.

If there are copies, print them all: the collector takes the newest.

**T**: what one transcript says.

| Field | |
|---|---|
| first, last | The earliest and latest `timestamp`, as written in the file (ISO 8601, UTC) |
| odd | `1` if its format isn't understood, otherwise `0`. See below |
| tool | The tool the last message called, if its name has only letters, digits and `_ . : -`. Empty once a later message calls none |
| file | Only for Read, Edit, Write and NotebookEdit: the file's name, **without its folder** |
| model, effort | Those of the last real reply, not `<synthetic>`. An effort that isn't a plain word is left out |
| context | That reply's input, cache read, cache creation and output tokens, added up. Empty after a compaction |
| compacted | `1` if there was a compaction after that reply, otherwise `0` |

**U**: after the `T` of the same file, one for each model with its tokens. A message is written in several lines with the same ID, and only the last one counts.

**E**: instead of `T` and `U`, for a transcript that couldn't be read to the end. One that vanished after it was listed prints nothing.

**B**: what a lookup of a transcript's branch found. See [Branches](#branches). Only a reader that looks up several in one run prints it.

**I**: the run ended before it read every transcript, and the reader gives `incomplete`.

### Paths

Relative to `projects`, starting with `./` and with `/` between folders, also on Windows: `./C--Users-me-app/<session>.jsonl`. The same file must always have the same path, letter by letter, because the collector remembers it by its path.

### Size, time and identity

Together they are the file's stamp, and a transcript is read again only when that changes. All three are whole numbers, and the time is in seconds since 1970, rounded down. They must be those of the file itself: Windows can be late to update what a folder's list says about a file that is being written.

On macOS the identity is the inode. PowerShell 5.1 can't ask for a file's number without compiling code, so another one can take its place if it:

- stays the same while the file only grows. If it changed, a big transcript would be read again on every refresh.
- is different, as far as possible, when another file takes the same name. If it isn't, a replaced transcript over 20 MB can be up to 10 s late, and one with the same size and second isn't noticed.

The Windows reader uses the last 10 digits of the creation time, which nearly does. But Windows gives a file the creation time of one with the same name that was deleted or renamed up to 15 s before. Identity is never compared between two paths.

### Escapes

Text keeps its JSON escapes, such as `\n` and `ñ`, with two exceptions: `\"` becomes the character U+0001, and `\\` becomes U+0002. JSON can't contain either one unescaped, so nothing is lost, and no text can break a line or a field. Replace `\\` first. The collector undoes it. Escapes may also be written another way that means the same, such as `ñ` for `\u00f1`, and half of an emoji may become U+FFFD: Windows' JSON library gives plain text.

This is for type, task, model and worktree branch in `A`, and file in `T`. The other fields are printed only if they need no escapes. A string over 10,000 characters counts as empty.

## When something is wrong

Never print zeros for something that wasn't understood.

| | |
|---|---|
| The last line is half-written | Skip it. It's there the next time |
| A message without an ID, model or tokens | Skip that message |
| A `sessions` file or `meta.json` is half-written | `S` alone, or no `A` |
| A transcript can't be read | `E` |
| Claude Code changed its format | `odd` is `1` |

`odd` is `1` if any of these is true of the complete lines:

- None has a `type`.
- There are `user` or `assistant` lines, but no time.
- There are replies, but none with an ID, a model and tokens. `<synthetic>` ones don't count.
- There are signs of a reply (a tool result in a `user` line, or a message with the role `assistant` and tokens), but no `assistant` line.
- There is space around JSON's structure, which Claude Code doesn't write.

A session with prompts and no replies is fine.

### Exit codes

| Code | |
|---|---|
| 0 | It ran to the end. Single files may still have an `E` |
| 3 | `.claude`, `sessions` or `projects` isn't there |
| Any other | It failed, and none of its output is used |

## Branches

On macOS each lookup is a run of its own, at most every 5 s. It prints the branch's name and a line feed, as Git has it and without escapes, or nothing if the folder has no branch.

| Code | | What the panel does |
|---|---|---|
| 0 | It looked | Shows the branch, or none |
| 4 | It isn't allowed to look in the folder | Clears it, and asks again ever less often |
| 5 | The transcript doesn't say the folder yet, or is being moved | Keeps the last one |
| Any other, or no answer in 2 s | | Keeps it once, then the same as 4 |

On Windows one run looks up several, and prints a `B` line for each, with the code and the name. It has one more code:

| Code | | What the panel does |
|---|---|---|
| 6 | The folder may not answer: it is on the network, behind a symbolic link, or only in the cloud | Asks about it in a run of its own (`-Branch`), which is stopped after 5 s |

The name has no control characters, as they would break the line. Windows says whether a drive is on the network without asking the network, so the first run never waits. If there are too many lookups, the rest have no line and are asked about again in the next run. When a folder on this PC has a `.git` file that points to another computer, the answer is no branch: opening that would send the other computer proof of who the user is.

## Privacy

Only these fields may leave a script, on any output. No prompts, replies, commands, working folders, computer name or environment values, and errors carry no paths. `collect.test.js` checks this.

## Testing a reader

`test/made-up.js` has the made-up sessions. `collect.test.js`, `branches.test.js` and `lines.test.js` have the expected results, and get everything that depends on the system from `system.js`, which is `system-mac.js` or `system-windows.js`. How each one runs, and what only its system has, is in `reader-mac.test.js` and `reader-windows.test.js`.

Only GitHub's Windows job runs the real `reader.ps1`. It also runs two files that `npm test` leaves out: `test/windows/policies.js`, which changes the script policy of the whole PC, and `test/windows/speed.js`, which only prints times.
