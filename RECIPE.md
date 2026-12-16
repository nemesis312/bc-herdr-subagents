# Subagents

A panel beside the terminal that shows the subagents of the Claude Code session in the current tab: which ones are running, who called whom, and what each one is doing. Every agent has a box with its task, status, model, effort, context and git branch, and a line from its caller. Below are how much of the plan's 5-hour and weekly limits is used, and the output tokens of each model, split by agent. A fourth section, off by default, lists what the person typed in that session. It is for macOS and Windows, and for Claude Code only.

![Subagents](preview.png)

## What you see

The panel fills its pane: theme `surface` background, `foreground` text at 13px. Up to four sections go from top to bottom, with a 1px `border` line between them. The last one, Your messages, is off by default. Each starts with a 36px heading: the name on the left, a 12px `muted` note on the right. All colors are the names in Herdr's `theme()`, so the panel follows light and dark themes.

**Agents.** The note counts the subagents, such as "3 working, 2 done", or says "No subagents yet".

- **Boxes** are 204 to 240px wide and 96px high, with a `popover` background, 10px corners and a 2px border in the status color. Each has:
  - A 32px circle with two initials, in the model's color: Opus `ansi1`, Sonnet `ansi5`, Haiku `ansi6`, Fable `ansi2`, any other `muted`.
  - The name at 13px, then the task and the status at 12px, with a 6px status dot. The main session is called "Claude", and its task is the terminal's title without the spinner.
  - In `muted`, the last reply: "Sonnet 5.5 · high · CTX 129k". Context is a size in tokens, never a percentage.
  - In `muted`, a branch icon and the branch. " · worktree" follows only for agents that Claude Code gave their own git worktree. If its branch isn't known, "worktree" stands alone.
  - What isn't known is left out. Before the first reply, the line says "Sonnet · waiting for first reply", or "Waiting for first reply" without a model. When text doesn't fit, the model or the branch is cut, never the context or "worktree".
- **The done box** is 36px high, with an `input` border and "✓ 12 done" in `muted`.
- **Lines** are 2px, in the status color of the agent they lead to. They are dashed (6 on, 5 off) for working and stopped agents, and solid for the rest.
- **Three arrangements**, chosen by width:
  - Side by side, when every box gets at least 204px: 16px between boxes, 44px between levels, curved lines.
  - Rows of 3, or of 2, centered under their caller, 32px apart, with square lines. An agent that called others gets its own row, with its agents right below. With one level of agents, 2 columns need a panel of 448px and 3 need 668px. Each nested level needs 32px more.
  - An indented tree when 2 columns don't fit: one box per line, 92px high, 8px apart, indented 24px per level. Deep trees indent less, to keep boxes 160px wide where the panel allows it.
- **Details** of the selected box, in a `chrome` strip with 8px corners: name and task, then "Main session" or "Called by Orchestrator", model, effort, branch, context, tokens out, in and cache, status, and "Now: Edit export.go".

**Plan limits.** The note is the reading's age: "Updated 2m ago". There is one 18px bar for "5-hour window" and one for "Weekly", `muted` on `chrome`, with "62% used" on the right. Below each: "38% remaining" and "Resets in 1h 48m".

**Model usage.** The note is "Output tokens, split by agent". There is one 18px bar per model in the model's color, the one with the most output first, with its total on the right. The longest bar fills the track. Each bar has a part per agent, 2px apart. Parts narrower than 5px are joined at the end. Without data it says "No tokens yet", or "No tokens to show" without a session.

Names in both bar sections take 30% of the width, from 92 to 140px.

**Your messages.** What the person typed in the session, newest first: messages, slash commands and `!` commands, without their output. The heading has no note, and a "Show all 31" button when there are more than 5.

- **A row** has the start of the text on up to 2 lines of 18px, cut without "…", with line breaks as spaces. On the right, at 12px in `muted`, is its time: "14:05" today, "Dec 5, 14:05" before. Below that, "Image" or "3 images" if it has any. Commands are in the terminal's font at 12px.
- **An open row** has a `chrome` background and the whole text. Below are its time and a Copy button, which says "Copied" for 2 seconds.
- **A text over 10,000 bytes** says "Too long to show here" in `muted`, and an image without text says "Image". Neither can be clicked.
- **Characters that could mislead,** such as direction controls, show as "�". Copy gives the exact text.

## How it behaves

**Opening.** `Cmd+Shift+A` on macOS, `Ctrl+Shift+A` on Windows, or "Show subagents" in the command palette, opens the panel to the right of the terminal. The same again closes it. The keyboard stays where it was; if it was on the panel being closed, it goes to the terminal. A tab has at most one panel.

**Which session.** The Claude in this tab that has the keyboard, else the last one shown, else the first.

**Statuses of a subagent:**

| Status | When | Look |
|---|---|---|
| Working | Not finished, active in the last 5 minutes | `working` color, dashed line, dot pulsing from 0.25 to 1 opacity every 1400ms. "Working 5m · Edit export.go" |
| Quiet | Not finished, no activity for 5 minutes | `idle` color, `muted` text, solid line. "Quiet 7m", plus the tool |
| Done | Marked finished | `done` color, solid line. "Done in 10m 30s" |
| Stopped | Stopped by the person, or unfinished and last active before the current Claude process started | `idle` color, `muted` text, dashed line. "Stopped after 2m" |

The main session is "Working", with its current tool, while Claude Code says it is busy, and "Idle" otherwise. There is no blocked status: a subagent waiting for an answer looks working, then quiet. Quiet may be a long command or a dead agent, because the files don't tell them apart. A finished agent that is resumed goes back to working.

**Folding.** Each caller shows its unfinished agents, plus up to 3 that ended in the last 5 minutes. An ended agent also stays while anything below it is unfinished. The rest go into the done box, whose number includes stopped agents and everything below the hidden ones. If only one would be hidden, it is shown instead.

**Clicks:**

- A box: shows its details, with a 3px halo in `accent` at 35%. The main session is selected at first.
- A done box: shows that caller's hidden agents. "Fold done", in the Agents heading, then folds all of them again.
- A message: shows its whole text, and another click closes it. Several can be open, and an open one stays listed when newer ones arrive.
- "Show all 31": lists every message. With 200, the most it keeps, it says "Show last 200". "Show last 5" goes back, and closes the open ones.
- The sliders button, always at the top right: opens or closes the settings.

**Settings.** A `chrome` list headed "Sections", "Shown from top to bottom". Each section has an up arrow, a down arrow and a switch. An arrow that can't move is dimmed and does nothing. "Reset to default" puts them in the order Agents, Plan limits, Model usage, Your messages, with the first three on and the last one off. Changes apply at once in every open panel, and Herdr remembers them. With all four off, the panel says "All sections are off. Turn one on in settings."

**Hovers.** Buttons get a `hover` background and icon buttons a tooltip. The text of a done box goes from `muted` to `foreground`. A part of a usage bar says whose it is: "Go: 17.4k", or "4 more: 1.2k" for the joined ones.

**Scrolling.** The chart scrolls on its own and the rest stays in place. If that would leave it less than 200px, the whole panel scrolls, and it goes back at 240px. For a chart shorter than that, its own height is enough. While Your messages is on, the whole panel always scrolls.

**Without a session to show,** the Agents section says one of these, and Plan limits, Model usage and the settings still work:

- "Loading…", also while a session too big for one read is read in parts for the first time.
- "No Claude Code session in this tab."
- "This Claude runs on another machine, which isn't supported yet."
- "Can't read this session."
- On Windows, when Herdr works inside WSL: "The subagents panel doesn't support WSL yet." Nothing is run then. Plan limits and settings work.
- On a PC whose policy forbids script files: "This PC doesn't allow PowerShell scripts, so the panel can't read Claude Code's files."
- When Windows marked `reader.ps1` as downloaded: "Windows blocked one of this panel's files because it was downloaded. To allow only that file:", four numbered steps to unblock it, and the mod's folder with a Copy button.

**Your messages** then says the same, or "Can't read your messages." when something can't be read. It also says that alone, with the other sections working, when only the messages can't be read. Before anything was typed it says "Nothing typed in this session yet." If several sessions may be the tab's and nothing tells them apart, it says "Can't tell which Claude Code session is this tab's." and shows none.

**Plan limits states:**

| Situation | What it says |
|---|---|
| No plugin file | "Run this in a terminal to see your plan limits here. Then start a new Claude Code session, or type /reload-plugins in an open one.", and the install command with a Copy button, which says "Copied" for 2 seconds. On Windows the text ends with "The command needs Git." |
| No reading yet, or one dated over a minute in the future | "Waiting for Claude's next reply. Accounts without plan limits, such as API keys, stay like this." |
| 90% used or more | The bar turns `blocked`, with a warning icon and "Nearly used up, 6% remaining" |
| 100% used | The same, with "Used up" |
| The window has reset since the reading | An empty bar, no percentage, and "Reset 20m ago. New numbers after Claude's next reply." |
| Every window has reset | Also "If this doesn't change, check that the plugin is on." |
| No reset time | The bar without it, until the reading is older than the window. With no bar left, "New numbers after Claude's next reply." and the line about the plugin |
| A file it can't understand | "Can't read the plan limits. Update the plugin or the mod." |

A window missing from the reading has no bar. Used is rounded, and remaining is 100 minus that. From 99% to just under 100% it shows 99%.

## Built from

To add these files as they are, copy `mods/subagents` to `~/.config/herdr-app/mods/` and add one key from `keys.json` to the person's: only the one of their own system. Nothing else is needed. The repo's npm installer does the same two things.

`keys.json` has two keys in `global`, both `"mod.open:subagents"`: `cmd-shift-a` for macOS and `ctrl-shift-a` for Windows. The file has both because a mod has one `keys.json` for every system. **Don't merge it whole: add only the key of the person's own system.** `ctrl-shift-a` works on a Mac too, so someone there who gets both also opens and closes the panel with `ctrl-shift-a`, and programs in the terminal no longer receive that key. If both were added, remove the other system's line. Ask before replacing a key the person already uses.

**On Windows,** Node and Git aren't needed for the panel. Only the optional plugin needs Git (see [the plugin's command](#watch-out)). Copy every file of `mods/subagents`, also `reader.ps1`: without it the panel can't read anything. Download with a program, not with a browser, as Windows marks what a browser downloads and then refuses to run that script. There are two steps in PowerShell, with reading and asking between them.

First, download to a new folder. This installs nothing, and prints the folder:

```powershell
$repo = $null
$repo = & {
  $ErrorActionPreference = "Stop"
  $folder = Join-Path $env:TEMP "bc-herdr-subagents-$([guid]::NewGuid())"
  New-Item -ItemType Directory $folder | Out-Null
  curl.exe -fsSL "https://github.com/nemesis312/bc-herdr-subagents/archive/refs/heads/main.tar.gz" -o "$folder\repo.tar.gz"
  if ($LASTEXITCODE -ne 0) { throw "The download failed." }
  tar.exe -xzf "$folder\repo.tar.gz" -C $folder --strip-components 1
  if ($LASTEXITCODE -ne 0) { throw "The download can't be unpacked." }
  $folder
}
$repo
```

If that shows an error, stop there. Otherwise, before the second step:

1. Read every file in `mods\subagents` of that folder, and its `keys.json`.
2. Look in `.config\herdr-app\mods` in the person's home folder. Herdr must have been opened once, so that it's there. If it already has a folder `subagents`, the second step replaces its files. If that isn't this mod, ask what to do.
3. Tell the person what is in [Watch out](#watch-out), and go on only if they agree.

Then copy the mod and delete the download. In another PowerShell window, or if each command gets a new one, first set `$repo` to the folder that the first step printed, in single quotes.

```powershell
& {
  $ErrorActionPreference = "Stop"
  if ([IO.Path]::GetFileName("$repo") -notmatch '^bc-herdr-subagents-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') { throw "Download it first, or set `$repo to the folder of the download." }
  $mods = Join-Path $env:USERPROFILE ".config\herdr-app\mods"
  if (-not (Test-Path -LiteralPath $mods)) { throw "Open Herdr once, and then do this step again." }
  Copy-Item -Recurse -Force -LiteralPath "$repo\mods\subagents" $mods
  Get-Item -LiteralPath "$mods\subagents\reader.ps1" -Stream Zone.Identifier -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force -LiteralPath $repo
}
```

It should print nothing. An error means that it stopped there. If it prints something about `Zone.Identifier`, the script is marked as downloaded. Once the person agrees, remove the mark from that one file, and change no policy:

```powershell
Unblock-File -LiteralPath (Join-Path $env:USERPROFILE ".config\herdr-app\mods\subagents\reader.ps1")
```

Then copy `keys.json` in the same folder as `mods` to a backup, and add the line `"ctrl-shift-a": "mod.open:subagents",` as the first one in `global`. Use your own tool for editing files, not `Set-Content` or `Out-File`: PowerShell 5.1 adds an invisible mark at the start, and Herdr then can't read the file and goes back to its default keys. At the end, run `herdr-app check` with the path of the new folder.

One mod, no layout and no other mods. `mod.json` has `"place": "none"`, the palette entry, and a frameless overlay window of 1 by 1. That overlay is the toggle: `mod.open` starts the mod with `props().overlay`, and `init` runs the commands below and closes the overlay. The panel is the same mod in a pane, with props `{ tab }`.

| File in `mods/subagents/` | What it does |
|---|---|
| `main.js` | The toggle and the panel: timers, clicks, and the sections in order |
| `tabs.js` | Finds the panel's tab and its Claude, and lists the commands that open or close the panel |
| `session.js` | Remembers each terminal's data, selection and open done boxes |
| `collect.js` | Runs the scripts, parses their rows, and reads only what changed |
| `script.js` | The four shell scripts, as text: list the files, read transcripts, find a branch, pick what was typed |
| `reader-mac.js` | Runs those on macOS |
| `reader-windows.js`, `reader.ps1` | The same on Windows: one PowerShell 5.1 script, and what runs it |
| `watch.js` | Decides when to read on Windows, where each read starts PowerShell |
| `branches.js` | Decides when to look up each agent's branch |
| `model.js` | The tree, statuses, folding and token totals |
| `place.js` | Positions boxes and lines, and decides what scrolls |
| `labels.js` | Writes names, times, tokens and status lines |
| `chart.js` | Draws boxes, lines and details |
| `limits.js`, `plan.js` | Decide what Plan limits says, and draw it |
| `bars.js`, `usage.js` | Measure the usage bars, and draw them |
| `prompts.js`, `history.js` | Decide when to read your messages and what each row says, and draw them |
| `sections.js`, `settings.js` | The sections' order and switches, and their list |
| `head.js` | Section headings and small buttons |
| `branch.svg`, `warning.svg`, `settings.svg`, `up.svg`, `down.svg` | The icons: 10 by 12, 12, 14, 12 and 12px, drawn in `currentColor` |

- **From `herdr`:** `appHome`, `checking`, `closeOverlay`, `exec`, `focused`, `home`, `panes`, `props`, `readTextFile`, `run`, `settings`, `shared`, `setShared`, `terminals`, `theme`, `watchFolder`, `window`.
- **Commands:** `pane.split {direction: "right", pane, mod: "subagents", props: {tab}}`, `pane.close {pane}`, `pane.focus {pane}`.
- **Shared state:** `subagents.sections`, a list of `{id, on}` with the ids `agents`, `limits`, `usage` and `messages`. Unknown ids are ignored, and missing ones go last, on, except `messages`, which is off.
- **Drawing:** `PathBuilder` and `window.paint_path` for the lines, `.loop("opacity", …)` for the dot, `cx.write_to_clipboard` for Copy.
- **Programs on macOS:** `/bin/sh -c <script>` through `exec`, with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. The scripts use `ps`, `tr`, `grep`, `awk`, `stat`, `tail`, `date` and `cut`.
- **Programs on Windows:** only `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`, which runs `reader.ps1` with `-ExecutionPolicy RemoteSigned`. Before the first time, and after a failed one, it runs a single command that asks whether scripts are allowed.
- Git is never run.

**Timing.** A 500ms timer looks for the tab's Claude. Every 2 seconds it reads the session and the limits file. On Windows it reads the session only when one of its files changed or a branch is due, and otherwise once a minute. After each run it rests twice what the run took, and at least 5 seconds. That is 1 second instead of 5 when the panel is shown again or another Claude comes in front, for a load in parts, after the first two failures in a row, when no Claude was found, and, at most once every 30 seconds, when the process in front or Claude's file in `sessions` changes. It does none of this while the window is hidden or another tab is in front. While Your messages is on, they are read when the main transcript changes: on macOS in a run of their own, on Windows in the same run as the rest.

**The optional plugin** is not part of the gallery copy, and nothing else needs it. It is a Claude Code plugin, `bc-plan-limits`, in the same repo, for Claude Code 2.1.333 or newer. The person installs it in a terminal:

```sh
claude plugin install bc-plan-limits --marketplace nemesis312/bc-herdr-subagents
```

When a turn of the main session ends with an answer, it saves `~/.claude/plugins/data/bc-plan-limits-bc-herdr-subagents/plan-limits.json`. Times are in milliseconds:

```json
{ "v": 1, "readAt": 1767261600000, "fiveHour": { "usedPct": 62, "resetsAt": 1767268800000 }, "sevenDay": { "usedPct": 41, "resetsAt": 1767441600000 } }
```

`resetsAt` can be null, and so can either window. All three of `readAt`, `fiveHour` and `sevenDay` are null until the first reading.

## Watch out

**Tell the person before adding it:**

- **It runs programs:** `/bin/sh` with the macOS tools listed above, only to read. On Windows, PowerShell 5.1 with `reader.ps1`, allowed for that run only. It changes no policy, and if the person or their company chose to forbid scripts, it doesn't run.
- **On Windows, each read adds to Windows' own PowerShell log.**
  - What the panel puts in it, on GitHub's Windows: about 12 KB for each start of PowerShell, with its command line. The panel's part of that has only numbers: process numbers, times and sizes. No folders, names or IDs. While Your messages is on, there is also the switch `-Prompts`, which says only that.
  - That log keeps 15 MB unless someone changed it, and drops the oldest entries when it's full. While Claude works without a pause, the panel starts PowerShell about every 6 seconds. At that rate, the log is expected to fill in about 2 hours of constant work, which pushes out older entries, also those of other programs. That matters to someone who uses them, such as a company.
  - Some companies switch on "script block logging". Windows may then also log the text of `reader.ps1` and its path, which usually has the user's name. That is how Windows describes it, and hasn't been tried here.
- **On Windows, the plan limits plugin needs Git,** as Claude Code clones this repo to install it. Without it, the install command stops with "Failed to clone marketplace repository: Command 'git' not found". If the person agrees, install it with `winget install --id Git.Git -e --source winget` and go on in a new PowerShell window. The panel itself doesn't need it.
- **It reads files outside its folder:** Claude Code's session list, transcripts, agent metadata and the plugin's file, all in `~/.claude`. To find branches, it also reads `.git` and `HEAD` in the working folders of the main session and of active agents, or in a folder above them. If `.git` is a file, it follows the folder that file names.
- **On macOS it looks at the environment of Claude's processes** with `ps`, to match each one to its Herdr terminal. The comparison stays in the shell. If several match, it also looks at the number and parent of every process. On Windows it uses the process numbers that Herdr gives and, if those aren't enough, the number, parent and start time of every process. It never looks at their environment or command lines.
- **It writes nothing in any of those places and makes no network requests,** with one exception on Windows: if an agent works in a folder of another computer, the panel opens that folder to find its branch, as the agent itself does. Herdr keeps the section settings in its own shared state.
- **macOS may ask once for each protected folder,** such as Documents, Desktop or Downloads. If the person refuses, only the branch is missing.
- The panel shows task names, branch names and plan usage, which matters when sharing a screen.
- **Your messages shows what the person typed as plain text, also passwords and keys.** It is off by default: leave it off unless they ask for it.
  - Only while it is on, that text leaves the script. It stays in the panel's memory and is shown on screen. The first 100 characters of each message are also given to screen readers, and only a click on Copy puts one on the clipboard. It never goes into arguments, logs, files or the network.
  - Sharing a screen or a screenshot shows it. Local programs can also capture Herdr's window with `herdr-app shot`.

**What it assumes:**

- macOS, or Windows 10 or 11 with Claude Code installed directly and not inside WSL. Claude Code's default folder, `~/.claude`.
- Built against Herdr 0.1.21 and Claude Code 2.1.346. Claude Code doesn't document these files, so an update can break it.
- The mod is called `subagents`. To rename it, also change `PANEL` in `tabs.js`, the two `mods/subagents` paths in `main.js` (the one of `reader.ps1`, and the folder that the panel shows when Windows blocks it), the `mods/subagents/` icon paths in `chart.js`, `plan.js`, `settings.js` and `head.js`, the palette entry in `mod.json`, and the key.

**How to read Claude Code's files:**

- **Registry:** `~/.claude/sessions/<pid>.json` has `sessionId`, `startedAt` in milliseconds, `entrypoint` and `status` (`busy` while working). Match the process to the pane by `HC_TERMINAL_ID` in its environment, never by folder. `ps` prints the arguments first, and they can mention any terminal, so take them out. What a tab starts inherits that ID, so if several match, take the one in front, or else those that descend from the terminal's own process. On Windows, take the process in front from `terminals()`, and if it isn't a Claude, go up from each Claude through its parents to the terminal's own process. Keep the entries with `entrypoint` `cli`, and use the oldest: `claude -p` in the same terminal has the same ID. If several sessions are still left, show no messages, as they may be another's. After `/clear`, former sessions are nested in the same file, so read only the top level.
- **Transcripts:** `~/.claude/projects/*/<sessionId>.jsonl`, and `<sessionId>/subagents/agent-<id>.jsonl` beside it. They have one JSON object per line, and the last may be half written. After `/clear`, a running agent's transcript stays in the former session's folder until it ends.
- **Agent metadata:** `agent-<id>.meta.json`, next to the agent's transcript, has `agentType`, `description`, `model`, `parentAgentId`, `finished`, `stoppedByUser` and `worktreeBranch`. When an agent ends without changing its worktree, Claude Code removes it and writes the file anew, with `worktreeCleanlyRemoved` instead of `worktreeBranch`. Remember the name while the panel is open. An agent whose caller is missing goes under the main session.
- **Tokens:** one message takes several lines with the same `message.id`, so a plain sum is too high. Keep the last `message.usage` of each ID, then add them up by `message.model`.
- **The last reply:** model, effort and context all come from the last `assistant` line with usage. Ignore the model `<synthetic>`. Effort is the line's own `effort`. Context is `input_tokens` + `cache_read_input_tokens` + `cache_creation_input_tokens` + `output_tokens`.
- **Compaction:** a `system` line with `subtype` `compact_boundary` clears the context until the next reply.
- **Current tool:** the last `tool_use` in `message.content`, until another message has none. Show a file name only for Read, Edit, Write and NotebookEdit. Bash never shows its command.
- **What was typed:** only in the main transcript. `user` lines with `origin.kind` `human`, and attachments of type `queued_command` with the same mark, for messages sent while Claude works. Commands have no mark: slash commands start with `<command-name>` or `<command-message>`, and `!` commands with `<bash-input>`. Leave out a message that is wholly an `<hc from=…>` note, which Herdr's `hc` types for other terminals and agents.
- **Branch:** take the last `cwd` in the transcript, go up to the first `.git`, and read `HEAD`. Don't use the transcript's `gitBranch`: it is the branch of the folder where the session started. Don't run `git`: without Apple's developer tools it opens an install dialog.

**What a fresh build would get wrong:**

- Filter in the shell. Transcripts can add up to hundreds of MB, and only token counts, times, effort, model and tool names, and that file name may leave the script, plus what was typed while Your messages is on. Working folders never do, except on macOS in the name of the project's folder, which stays in the panel's memory. Parse the JSON structure: text in a message can imitate a token count.
- The `awk` of macOS gets slower with the square of a line's length when it replaces, joins or takes single characters. Lines can have megabytes, so take pieces of 1,000 characters.
- Project folders start with `-`, so keep `./` before their paths. Validate IDs, and pass them as arguments.
- If the files can't be understood, say so instead of showing zeros. A failed run keeps the last good result, and the message appears on the third in a row. A run that had no time for everything isn't a failure as long as it read something new: on Windows always, and on macOS during the first load of a session.
- Read a transcript again only when its size, time or inode changes. One over 20 MB that is growing is read at most every 10 seconds.
- `init`'s own argument doesn't hold the props. Call `props()`.
- Herdr gives the panel's size in window pixels. Divide it by `settings().zoom`.
- Every redraw redraws the whole window, so call `cx.notify()` only when something on screen changed. Never animate with a timer.
- `readTextFile` gives null without a file, and rejects one it can't read.

**Limits:**

- A run of the scripts has 10 seconds, with up to 4 reading at once. A branch lookup has 2 seconds, with up to 8 at once. On Windows one run does it all, and only folders that may not answer, such as those on the network, have a lookup of their own: 5 seconds, with up to 4 at once.
- Branches are checked every 5 seconds on macOS and every 30 on Windows, only for the main session and for working or quiet agents. After a refusal, or no answer twice in a row, the wait goes from 1 minute up to 5.
- On Windows, a repo whose `.git` data is on another computer or a network drive than the working folder shows no branch. Nor does one whose `.git` leads there through a link.
- On Windows, the first change after a pause shows at once. During constant work, changes show within about 6 seconds because of the rest after each run, and later on a slower PC: with runs of 3 seconds, within 12.
- A finished agent keeps the last branch seen. Reopening the panel forgets it, except for the branch name of a worktree that is still there. If it was removed, the box says only "worktree".
- Branch names are cut at 200 characters.
- Plan limits change only after a reply, so they can look frozen in a long turn. With two accounts, the latest reply wins.
- Your messages keeps the latest 200, of up to 10,000 bytes each. A lone Claude started in tmux or an editor from the tab counts as the tab's. With `notes = false` in `hc`'s settings, what other agents send through `hc` can't be told apart and is listed too.

## Done when

- `herdr-app check mods/subagents` passes, run from the folder that holds `mods`, and `herdr-app status` shows no errors with the panel open.
- `Cmd+Shift+A`, or `Ctrl+Shift+A` on Windows, opens one panel to the right of the terminal, and typing still goes to the terminal. Pressing it again closes it. The palette entry does the same.
- In a tab without Claude, Agents says "No Claude Code session in this tab." and the settings still open.
- When Claude starts two subagents, two boxes appear with dashed lines and pulsing dots. When one finishes, its line is solid and its status says "Done in" and a time.
- Clicking a box puts the halo on it and changes the details. Clicking a done box shows the agents in it, and "Fold done" hides them again.
- With three agents showing, making the panel narrower goes from side by side to rows of 2 below 668px, and to the tree below 448px. No boxes overlap.
- Moving or switching off a section changes every open panel at once. It stays that way after closing and opening the panel.
- On a new install, Your messages is off. Once it's on, it lists the latest 5 things typed in the tab's session. A click opens one, and Copy puts its exact text on the clipboard.
- Without the plugin's file, Plan limits shows the install command, and Copy puts that command on the clipboard. The other sections work.
- With the example file above and times that fit today, Plan limits shows "62% used" and "38% remaining". With 94 instead of 62, the bar changes color and it says "Nearly used up, 6% remaining".
- The total of each model matches a count of the output tokens in the session's transcripts that takes each message ID once.
