# The reader

A reader gets what the panel needs out of Claude Code's files. Each system has its own, and the rest of the mod doesn't know which one it has. The macOS reader is `mods/subagents/reader-mac.js`, with its scripts in `script.js`. The Windows one will be `reader.ps1` and a small file that runs it.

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

`branches` never holds up a refresh. `follow(live)` gets `[id, transcript path]` of every agent whose branch may change, the main session being `main`, and returns at once. `of(id)` is the last branch seen, or null. `forget("main")` is called when the session changes. When to look is the reader's business: `Branches` in `branches.js` is for one that asks about each folder separately.

### How one run per refresh fits (Windows)

- The script gets `known`, finds the session, lists it, applies the rule of `staleFiles()` and prints all the lines at once. `parseList` and `parseRead` each skip the other's lines, so both take the whole output.
- It picks the session by the rule of `pickSession()`: of the complete `S` lines with entrypoint `cli`, a valid ID and a start, the one that started first.
- `follow()` only notes who to ask about. The next run looks them up, if 30 s have passed.
- The reader remembers the `A` line of each `meta.json` with its stamp, and sends the stamps and whether the agent had finished, which `staleFiles()` needs.
- With 300 agents, the stamps alone may pass Windows' limit of 32,767 characters for a command line, and Herdr's `exec` has no standard input. They need another way in, such as a file in Herdr's own folder, never in `~/.claude`.

`staleFiles()` as a rule: read a transcript if it isn't in `known`, or if its stamp changed. But wait if it's over 20,000,000 bytes, `recent`, has the same identity, isn't smaller than before and its agent hasn't finished.

## The lines

UTF-8 without a byte order mark. Every line ends with a line feed alone (`\n`): a carriage return would become part of the last field. Fields are separated by one tab, and an empty field means not known. The type of line comes first. Lines of types not listed here are ignored. Numbers have digits only, with no sign, separators or exponent.

```
S  session ID, start, entrypoint, status
A  path, type, task, model, parent, finished, stopped, worktree branch
F size:mtime:identity path
T  path, first, last, odd, tool, file, model, effort, context, compacted
U  path, model, output, input, cache read, cache creation
E  path
```

`F` is the exception: it has spaces instead of tabs, and the path is the rest of the line.

**S**: one for each Claude process in the terminal, from `sessions/<pid>.json`. `start` is `startedAt`, in milliseconds since 1970. An `S` alone means that the file is incomplete or isn't a JSON object.

**A**: one for each complete `agent-*.meta.json` of the session. The fields are `agentType`, `description`, `model`, `parentAgentId`, `finished`, `stoppedByUser` and `worktreeBranch`. `finished` and `stopped` are `true`, `false` or empty. One that is empty or half-written has its `F` line but no `A`.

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

### Paths

Relative to `projects`, starting with `./` and with `/` between folders, also on Windows: `./C--Users-me-app/<session>.jsonl`. The same file must always have the same path, letter by letter, because the collector remembers it by its path.

### Size, time and identity

Together they are the file's stamp, and a transcript is read again only when that changes. All three are whole numbers, and the time is in seconds since 1970, rounded down. They must be those of the file itself: Windows can be late to update what a folder's list says about a file that is being written.

On macOS the identity is the inode. PowerShell 5.1 has no cheap one, so another number can take its place if it:

- stays the same while the file only grows. If it changed, a big transcript would be read again on every refresh.
- is different, as far as possible, when another file takes the same name. If it isn't, a replaced transcript over 20 MB can be up to 10 s late, and one with the same size and second isn't noticed.

The creation time, in digits, nearly does. But Windows gives a file the creation time of one with the same name that was deleted or renamed up to 15 s before. Identity is never compared between two paths.

### Escapes

Text keeps its JSON escapes, such as `\n` and `ñ`, with two exceptions: `\"` becomes the character U+0001, and `\\` becomes U+0002. JSON can't contain either one unescaped, so nothing is lost, and no text can break a line or a field. Replace `\\` first. The collector undoes it.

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

On macOS each lookup is a run of its own. It prints the branch's name and a line feed, as Git has it and without escapes, or nothing if the folder has no branch.

| Code | | What the panel does |
|---|---|---|
| 0 | It looked | Shows the branch, or none |
| 4 | It isn't allowed to look in the folder | Clears it, and asks again ever less often |
| 5 | The transcript doesn't say the folder yet, or is being moved | Keeps the last one |
| Any other, or no answer in 2 s | | Keeps it once, then the same as 4 |

One run that looks up several needs a line for each, with the same three answers. That line is added here together with the Windows reader.

## Privacy

Only these fields may leave a script, on any output. No prompts, replies, commands, working folders, computer name or environment values, and errors carry no paths. `collect.test.js` checks this.

## Testing a reader

`test/made-up.js` has the made-up sessions. `collect.test.js`, `branches.test.js` and `lines.test.js` have the expected results, and get everything that depends on the system from `system-mac.js`. Another reader needs a file with the same exports, and its own tests for how it runs, like `reader-mac.test.js`.
