# The reader

A reader gets what the panel needs out of Claude Code's files. Each system has its own, and the rest of the mod doesn't know which one it has. The macOS reader is `mods/subagents/reader-mac.js`, with its scripts in `script.js`. The Windows one is `reader-windows.js`, which runs `reader.ps1`.

This page is the contract between a reader and the collector (`collect.js`). `test/lines.test.js` compares the lines with those of a real run.

## The object

```js
reader.refresh(terminal, { session, known, timeLeft, owed, messages })
  // -> { session, metas, transcripts, fresh, failed, incomplete, unfinished, messages }
reader.messages(file, { timeout }) // -> the P lines, or null. Only if refresh() doesn't bring them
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
| `owed` | After an `unfinished` refresh, the paths of the transcripts that none has read since the first of them, or null. A reader must give each its turn. The macOS one tries all of them each time, so it doesn't need it |
| `messages` | Null unless "Your messages" is on and this reader's refresh brings them. Then `{ due }`, where `due` says that they must be read though the main transcript didn't change. See [What you typed](#what-you-typed) |

It gives:

| | |
|---|---|
| `session` | What `pickSession()` says about the `S` lines: the session, `undefined` if there is no Claude, or `null` if its file can't be understood. In the last two cases nothing else is needed. It is `unsure` if [several may be the terminal's](#which-session-is-the-terminals) |
| `metas`, `transcripts` | What `parseList()` makes of the `A` and `F` lines **of that session**, also right after `/clear`. Without `transcripts`, the session is known but its files couldn't be listed |
| `fresh`, `failed` | What `parseRead()` makes of the `T`, `U` and `E` lines, for exactly the transcripts that `staleFiles()` picks |
| `incomplete` | True if a run failed and others didn't. What they read is kept, and the refresh counts as a failure |
| `unfinished` | True if nothing failed, but there wasn't time for every transcript. What was read is kept, and the next refresh goes on. The macOS reader says so only on the [first load](#the-first-load-on-macos) of a session |

It rejects if nothing could be read. Every complete `meta.json` has its `fields` each time: a reader that doesn't read unchanged ones again must remember what they said.

`branches` never holds up a refresh. `follow(live)` gets `[id, transcript path]` of every agent whose branch may change, the main session being `main`, and returns at once. `of(id)` is the last branch seen, or null. `forget("main")` is called when the session changes. When to look is the reader's business: `Branches` in `branches.js` is for folders that are asked about separately.

### Which session is the terminal's

Both readers use the process numbers that Herdr's `terminals()` has, through `processesOf()` in `watch.js`: the terminal's process in front, and the one Herdr started.

1. If the process in front is a Claude, it's that one. If its file is half-written, it waits for it.
2. Otherwise, those that descend from the terminal's own process.
3. On macOS only, if there are none, every Claude with this terminal's `HC_TERMINAL_ID`. What a tab starts inherits it, also a tmux server or an editor that no longer descends from the tab. Without numbers from Herdr it starts here. On Windows there is no Claude then.

Only entrypoint `cli` counts, so `claude -p` doesn't. Neither does a file whose `startedAt` is more than 2 s before its process started: that process only has the number of a Claude that ended. On macOS, only processes with this `HC_TERMINAL_ID` are looked at in all three steps.

If several sessions are left, or one and a half-written file, nothing tells them apart. The agents are those of the one that started first, as ever. But its messages aren't read, as they may be from somewhere else: `pickSession()` says `unsure`, and the section "Can't tell which Claude Code session is this tab's.". If only one is left it counts as the terminal's, also when it was found by the variable alone.

### What you typed

`Prompts` in `prompts.js` is the same for every reader. It keeps what you typed in the session, for the section "Your messages", and decides when to read it: only while the section is on, and when the main transcript changed. Nothing is read, printed or kept while it's off, and then the runs are those of before, with the same arguments and output. Turning it off drops the text, and what a read that is still going finds is thrown away. The panel uses it through the collector: `showMessages(on)`, `prompts`, and `readMessages()` after each `collect()`.

The text of a session goes as soon as `collect()` finds another one, also if the panel is hidden by then and nobody calls `readMessages()`. It also goes when the session can't be listed three times in a row, along with the last good result, and when the terminal closes.

A reader gives the messages in one of two ways:

- **In a run of their own,** with `reader.messages(file, { timeout })`. macOS does this, with the script `PROMPTS`. The collector's refresh doesn't know about it, and nothing waits for it. It gives the `P` lines, or null if it couldn't read them or doesn't understand the format.
- **With the refresh,** without `reader.messages`. Windows does this, because it already reads that transcript, and a second start of PowerShell for each change would fill Windows' log twice as fast. `refresh()` gets `messages` and gives `messages: { file, lines }`: the main transcript as it listed it, and its `P` lines, or null for the same reasons. It leaves `messages` out if it didn't look, as when nothing changed or there was no time.

What both must do:

- Only the session's main transcript counts, never an agent's.
- The same messages with the same text, letter by letter. `test/prompts.test.js` runs against both.
- A failure is only the section's. The agents are read and shown as always.

On Windows, `-Prompts` is added to the run, and then:

- If the messages are due though nothing changed, as when the section was just turned on, the reader leaves that transcript out of what it says is known, and puts it first. So it's read once more, also if it's over 20 MB and was read a moment ago. `Pace` starts that run at once, after the short rest.
- The script picks the messages in the same pass. Anything that goes wrong there ends with `M` and code 1, and so does picking for more than 3 s. It looks at the clock between lines and between the images of one, but can't stop while Windows' JSON library reads a line.
- If several sessions may be the terminal's, the script picks nothing, and `Prompts` doesn't ask again until only one is left. The run that finds that out is followed by one that brings the messages.
- If the whole run fails, nobody knows why. So the next ones go without `-Prompts` for a minute, and the section says it can't read the messages.
- If there was no time for them, the next run goes on, as with any transcript.

After three failures in a row, on both systems, it tries again 10 s after the last one, then 30 s, 60 s, and every 5 minutes while the transcript stays the same. If it changed, 10 s are enough. On Windows that never starts a run: it only counts for those that start anyway.

### The first load on macOS

`READ` runs in up to 4 processes at once, and Herdr gives nothing of one that had no time for all its files. So until every transcript of a session has been read once, each process gets at most 100 MB at a time, or a single larger file, one part after another until the 9.5 s of the refresh are over. If time is all that was missing, the refresh is `unfinished`: the panel says "Loading…", and the next one, 2 s after at the latest, reads the rest. If a read fails for another reason, or a refresh reads nothing that was still owed, it fails as always.

After that, nothing is split, and a refresh without time for everything is `incomplete`, a failure.

### How one run per refresh fits (Windows)

```js
new WindowsReader({ exec, script, pids })
reader.problem // null, "forbidden", "marked" or "failed"
```

`script` is the full path of `reader.ps1`. It runs in that folder, and finds the person's home folder itself. `pids(terminal)` gives `{ foreground, own }`: the terminal's process in front, and the one Herdr started. Either may be missing. Without both there is no Claude, and nothing runs.

- The script finds the session, lists it, applies the rule of `staleFiles()` and prints all the lines at once. `parseList` and `parseRead` each skip the other's lines, so both take the whole output.
- It looks first at the process in front. Only if that isn't a session with entrypoint `cli`, it goes up from every Claude to the terminal's own process, and then it picks by the rule of `pickSession()`: of the complete `S` lines with entrypoint `cli`, a valid ID and a start, the one that started first.
- The reader remembers what each `meta.json` said, with its stamp, and the script prints an `A` line only for those that changed. One changed in the last 2 seconds is read again, as its time is in whole seconds.
- `follow()` only notes who to ask about. The next run looks them up, if 30 s have passed. A transcript that is new to the script is looked up in the same run, so the first one already has the branches.
- What the script needs to know goes in its command line, as Herdr's `exec` has no standard input and no file is written. Windows logs that line, so it has [only numbers, and few](#what-windows-logs).
- If there isn't time for every transcript, it reads the smallest ones and prints `I`. The largest one still owed goes first in the next run, so it gets its turn also while smaller ones keep changing. The next run goes on, after the [short rest](#when-it-runs-on-windows). Until each has been read once the panel says "Loading…", or keeps what it showed of this session before. Such a run isn't a failure if it read a file that was still owed. Each file counts once until all are read, so a run that only reads a growing file again does count as a failure.
- A branch that was looked up in a run of its own is shown when that ends, within half a second and with no other run. The panel asks the collector for it (`withBranches()`).

`problem` says why the last run couldn't read anything:

| | |
|---|---|
| `null` | It could, or Claude Code's folder isn't there |
| `"forbidden"` | This PC doesn't allow scripts: a company's policy or the person's own choice forbids them, or PowerShell is restricted |
| `"marked"` | Windows marked `reader.ps1` as downloaded |
| `"failed"` | Anything else, such as no answer in time |

Error messages are translated, so it doesn't look at them. After a run that failed, a second one asks for the policy and the file's mark. It is a single command, which Windows allows where it doesn't allow script files.

`RemoteSigned`, given for one run, counts more than what someone chose with `Set-ExecutionPolicy` for themselves or for the PC. So the same command runs once before the first run for a terminal, and if the choice is `AllSigned` or `Restricted`, the script isn't started. Without a choice, which is how Windows comes, it is. If the choice changes while the panel is open, the script sees it in the registry before it reads anything, and ends with 5. From then on the command goes first again, at most once a minute. A script that the person has signed themselves isn't told apart.

### What Windows logs

Each start of PowerShell 5.1 leaves several entries with its whole command line in the event log "Windows PowerShell", which other programs and users of the PC may be able to read. That can't be switched off for one program. So the arguments never have a folder, a name, or the ID of a session or an agent. Not a hash of them either, as a folder's name can be guessed and its hash compared.

What identifies a file is its mark: the last 10 digits of its creation time, the identity in its `F` line. The script gets:

| | |
|---|---|
| `-Foreground`, `-Terminal`, `-Budget` | Two process numbers, and the milliseconds it has. The start of PowerShell counts, as that alone can take seconds on a PC that is busy or was just started |
| `-Main` | The mark of the session's main transcript. If it isn't that one any more, as after `/clear`, the rest doesn't count and everything is read |
| `-Since` | Every file last changed before this second has been read. It is 2 s before the newest file or the last run, whichever is older |
| `-Again` | The marks of older files that weren't read |
| `-Same` | The stamps of newer files that were, except one that a file that wasn't read has too |
| `-Wait` | The mark and size of transcripts over 20 MB read less than 10 s ago |
| `-First` | The mark and size of the transcript to read before the rest. Agents that start together can have the same mark, and the size tells them apart |
| `-Ask` | The marks of the transcripts whose branch is due |
| `-Branch` | For a run that only looks up one branch, the mark of its transcript |
| `-Prompts` | No value. It also picks [what was typed](#what-you-typed) when it reads the main transcript. So the log says that the section is on, and nothing about the text |

The collector sees every file's stamp in the `F` lines. If a file changed and kept an older time, so that the script took it for known, or if two files have the same mark, it finds out there. Then a second run follows at once and reads it, or the next refresh does if there is no time left. That also happens when a transcript is moved, as its mark stays the same, and it's rare. If the list doesn't fit in the 32,767 characters that Windows allows, files are read again instead.

On GitHub's Windows, each start takes about 12 KB of that log, also with 300 agents: 8 entries with a command line of 254 characters. With paths and IDs in it, 300 agents took about 514 KB and 19,700 characters. The log is 15 MB by default, and drops the oldest entries when it's full. So about 1,300 starts fill it, which takes about 2 hours of constant work, as then there is one every 5.5 to 6 s. On a PC where a run takes 3 s there is one every 9 s, and it takes over 3 hours. `watch.test.js` counts the starts, also if Claude wrote in `sessions` all the time: at least an hour and a half. `test/windows/log.js` measures the size of each start and the log's own limit. The time to fill it is worked out from those, and nobody has seen it happen.

With "script block logging" on, which some companies use, Windows may also log the script's text and its path, in the log "Microsoft-Windows-PowerShell/Operational". That hasn't been tried. It is off on GitHub's Windows, where the script's text wasn't logged.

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
| The last run had no time for everything | As long as each one reads something that was still owed |
| The last run failed | Twice more. After that, only for the reasons above, and if `problem` says why, only once a minute or when the panel is shown |

Whatever the reason, it first rests twice what the last run took, and at least 5 s. The reader therefore takes at most a third of the time, on any PC. The first change after a longer pause starts a run at once, so it shows in about 1 s, or 1.5 on a PC like GitHub's. During constant work:

| A run takes | A change shows within | Typically |
|---|---|---|
| 0.4 s, the estimate for the PC that was measured | 5.8 s | 3.1 s |
| 0.9 s, GitHub's | 6.8 s | 3.9 s |
| 3 s | 12 s | 7.5 s |

These come from the made-up PC of `watch.test.js`, with Claude writing 10 times a second. A run that hangs is stopped after 9.5 s, and then rests 19.

It rests only 1 s, though still twice what the last run took, when the person is waiting for something to appear:

- The panel is shown again, shows another Claude of the same tab, or can watch a folder that it couldn't before.
- A load goes on in parts.
- A run failed, for the two tries after it.
- The last run found no Claude. Its file in `sessions` may come a moment after the panel.
- Another process is in front, or a file changed in `sessions` that may be about this terminal. There may be another session, as after `/clear`. This counts at most once every 30 s, as nobody has seen yet how often these change. A second one sooner than that waits for the long rest.

A transcript over 20 MB is read every 10 s. A change in it starts a run only once those have passed, so it shows up to 10 s later plus the run. If smaller files change too, the run may first have to rest, up to 5 s more. The collector says in `left` what its last run couldn't read: whether something failed, whether the next run can go on, and when a big transcript's time comes. That is how its last change is never left out.

Times, and an agent that becomes quiet, only need the panel to draw again, which it does every 2 s.

## The lines

UTF-8 without a byte order mark. Every line ends with a line feed alone (`\n`): a carriage return would become part of the last field. Fields are separated by one tab, and an empty field means not known. The type of line comes first. Lines of types not listed here are ignored. Numbers have digits only, with no sign, separators or exponent.

```
S  session ID, start, entrypoint, status
A  path, type, task, model, parent, finished, stopped, worktree branch, worktree removed
F size:mtime:identity path
T  path, first, last, odd, tool, file, model, effort, context, compacted
U  path, model, output, input, cache read, cache creation
E  path
B  path, code, branch
P  time, kind, images, long, text
M  path, code
I
```

`F` is the exception: it has spaces instead of tabs, and the path is the rest of the line.

**S**: one for each Claude that [may be the terminal's](#which-session-is-the-terminals), from `sessions/<pid>.json`. If one is enough to know the session, the others may be missing. Both readers print only the one in front if that is a Claude. `start` is `startedAt`, in milliseconds since 1970. An `S` alone means that the file is incomplete or isn't a JSON object.

**A**: one for each complete `agent-*.meta.json` of the session, or only for those that changed if the reader remembers the rest. The fields are `agentType`, `description`, `model`, `parentAgentId`, `finished`, `stoppedByUser`, `worktreeBranch` and `worktreeCleanlyRemoved`. `finished`, `stopped` and the last one are `true`, `false` or empty. When an agent ends without changing its worktree, Claude Code removes it and writes the file anew, with the last field and without the branch. The collector keeps the name it saw before. One that is empty or half-written has its `F` line but no `A`.

**F**: one for each of the session's files:

- `./<project>/<session>.jsonl`, in any project. On Windows `<project>` is the [folder's mark](#paths).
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

**P**: one for each thing typed in the session, the latest 200 and the oldest first. Only when asked for, and only from the main transcript.

| Field | |
|---|---|
| time | Its `timestamp`, as written in the file, or empty |
| kind | `message`, `command` for `/` or `shell` for `!` |
| images | How many it has. Nothing else about them |
| long | `1` if it's over 10,000 bytes, otherwise `0`. Then `text` is empty. They are counted as the file has them: an accent, a line break or a backslash takes 2, an emoji 4 and `\u00f1` 6. An escaped quote takes 1 |
| text | What was typed, with [escapes](#escapes). For a command, its `/` or `!` and what came after it. The name of an MCP server's command ends with ` (MCP)` |

`PICK` in `script.js` and `Add-Picked` in `reader.ps1` say what counts as typed, in the same order. A message that is wholly an `<hc from=…>` note isn't, also as a paste, with white space around it or too long to show. Claude Code's tags around a paste are still in the text, and control characters are still escaped: `prompts.js` removes both.

`clean()` there also turns half of a character into U+FFFD, as Herdr throws at a text with one and then draws nothing of the panel. `decode()` does the same for all other text. What is drawn, and what a screen reader hears, goes through `visible()` too: direction controls and tag characters, which can make a text look like another, show as U+FFFD. Flags made of tags stay. Copy gives the text without that change.

**M**: after the `P` lines of a transcript. The code is `0` if it was read to the end, also if nothing was typed, and `1` if it couldn't be read or its format isn't understood. Then there are no `P` lines. Only a reader that brings them with the refresh prints it: the macOS one says it with the script's exit code.

**I**: the run ended before it read every transcript, and the reader gives `unfinished`.

### Paths

Relative to `projects`, starting with `./` and with `/` between folders, also on Windows. Claude Code names a project's folder after the working folder, such as `C--Users-me-app`. The Windows reader prints the last 10 digits of that folder's creation time instead: `./1234567890/<session>.jsonl`. Folders made at the same moment have the same one, so the second by name gets `-2` after it, and so on. The macOS one prints the name. The same file must always have the same path, letter by letter, because the collector remembers it by its path.

### Size, time and identity

Together they are the file's stamp, and a transcript is read again only when that changes. All three are whole numbers, and the time is in seconds since 1970, rounded down. They must be those of the file itself: Windows can be late to update what a folder's list says about a file that is being written.

On macOS the identity is the inode. PowerShell 5.1 can't ask for a file's number without compiling code, so another one can take its place if it:

- stays the same while the file only grows. If it changed, a big transcript would be read again on every refresh.
- is different, as far as possible, when another file takes the same name. If it isn't, a replaced transcript over 20 MB can be up to 10 s late, and one with the same size and second isn't noticed.

The Windows reader uses the last 10 digits of the creation time, which nearly does. But Windows gives a file the creation time of one with the same name that was deleted or renamed up to 15 s before. Identity is never compared between two paths.

### Escapes

Text keeps its JSON escapes, such as `\n` and `ñ`, with two exceptions: `\"` becomes the character U+0001, and `\\` becomes U+0002. JSON can't contain either one unescaped, so nothing is lost, and no text can break a line or a field. Replace `\\` first. The collector undoes it. Escapes may also be written another way that means the same, such as `ñ` for `\u00f1`, and half of an emoji may become U+FFFD: Windows' JSON library gives plain text.

This is for type, task, model and worktree branch in `A`, file in `T`, and text in `P`, where both readers leave the other escapes as the file has them. The other fields are printed only if they need no escapes. A string over 10,000 characters counts as empty, except in `P`, which [says so](#the-lines).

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
| 5 | Windows only: the person chose a policy that forbids scripts |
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
| 6 | The folder may not answer: it is on the network, behind a symbolic link or behind a junction that can't be followed, or its `.git` file or `HEAD` is only in the cloud | Asks about it in a run of its own (`-Branch`), which is stopped after 5 s |

The name has no control characters, as they would break the line. Windows says whether a drive is on the network without asking the network, so the first run never waits. If there are too many lookups, the rest have no line and are asked about again in the next run.

Opening a folder of another computer sends it proof of who the user is. The only one the reader opens is an agent's own working folder, where the agent already is. Nothing that a repo says leads to another: not the path in a `.git` file, and not a link in place of `.git` or `HEAD`, or on the way to them. The script asks each link where it leads, without opening what is behind it, and follows it only on this computer. Otherwise the answer is no branch, at once. In a working folder on the network, no link is followed, and no junction either. A junction where a whole disk of this PC is mounted is a folder like any other. One that leads anywhere else without a usual path, such as `C:\...`, can't be followed: a repo that goes through it shows no branch, and a working folder behind it is looked up apart.

## Privacy

Only these fields may leave a script, on any output. No prompts, replies, commands, working folders, computer name or environment values, and errors carry no paths. `collect.test.js` checks this.

While the section "Your messages" is on, the `P` lines have what the person typed. That is the only exception for text, and no other line changes. It goes from the script's output to `Prompts`, in the panel's memory, and from there only to what Herdr draws: the text on screen, and the first 100 characters in the button's accessible name, which screen readers and other programs with that permission can read. Copy puts a message on the clipboard, where any program can read it, only when the person clicks. It never goes to a file, an error, the log or the arguments of a program. `prompts.test.js` checks that nothing of it is printed or kept while the section is off.

There is another exception, on macOS: the name of the project folder in the paths is made of the folder where the session started, such as `-Users-me-app`. It stays in the panel's memory and is never shown. Windows' lines don't have it.

On Windows, what goes into the script matters too, as [Windows logs it](#what-windows-logs). `reader-windows.test.js` looks for private words in the log itself.

## Testing a reader

`test/made-up.js` has the made-up sessions. `collect.test.js`, `branches.test.js`, `lines.test.js` and `prompts.test.js` have the expected results, and get everything that depends on the system from `system.js`, which is `system-mac.js` or `system-windows.js`. How each one runs, and what only its system has, is in `reader-mac.test.js` and `reader-windows.test.js`.

Only GitHub's Windows job runs the real `reader.ps1`. It also runs three files that `npm test` leaves out: `test/windows/policies.js`, which changes the script policy of the whole PC, and `test/windows/speed.js` and `log.js`, which only print times and how much is logged.
