# bc-herdr-subagents

[![CI](https://github.com/nemesis312/bc-herdr-subagents/actions/workflows/ci.yml/badge.svg)](https://github.com/nemesis312/bc-herdr-subagents/actions/workflows/ci.yml)

A panel for the [Herdr](https://herdr.dev) desktop app that shows the subagents of the Claude Code session in the current tab: which ones are running, who called whom, which model, effort, context and branch each one has, how much of your plan limits is used, and how many tokens each model has used. If you turn it on, it also lists what you typed in that session.

![The panel for a session with 33 finished agents: Claude's box with lines to its last two agents and to a box that says 31 done, the details of Claude, Plan limits with 28% and 10% used, and token bars per model](docs/images/panel.png)

*A real session: the one that built this version.*

## Supported systems

| System | |
|---|---|
| macOS | Supported |
| Windows 10 and 11, with Claude Code installed directly on Windows | New. Tried on one real PC with Windows 11, and tested automatically on GitHub's Windows computers with a stand-in for Herdr. See [what was checked](#what-was-checked-on-windows) |
| Windows with Claude Code or Herdr inside WSL (Linux inside Windows) | Not yet. If Herdr is set to use WSL, the panel says so |
| Linux, and Windows on ARM processors | Not tested |

It was built against Herdr 0.1.21 and Claude Code 2.1.346.

### What was checked on Windows

On a PC with Windows 11 Home, Windows PowerShell 5.1, Claude Code 2.1.345 and herdr-core 0.1.23. First with the version `9d91b45` of this mod:

- The panel was installed with a real download of that exact version. The shortcut opened and closed it.
- Windows Security stayed quiet.
- The plan limits plugin was installed, after installing Git, and the panel showed its numbers.

Then with the version `95d02c1`:

- The panel was updated with a PowerShell block, run from Claude Code's PowerShell tool and not in a normal window. The files matched that version.
- It was tried with two subagents and two tabs. New agents appeared in under 1 second, the first tool within about 5.7 seconds, and Done within about 5.4 seconds for one and 0.6 for the other. The numbers matched Claude Code.
- An agent in its own worktree showed its branch and "worktree" while it ran. When it ended without changes, "worktree" disappeared. That has been fixed since, but the fix hasn't been tried on a real PC or Mac yet.
- With `reader.ps1` marked as downloaded, the panel showed its message. A person followed the four steps, with Copy, and it worked again.
- It was open for about 30 minutes without errors in Herdr, with Claude idle most of the time. It read about once a minute while idle, and none of the 46 starts in Windows' log had the user's name.
- The light and the dark theme looked right, and no console windows flashed.

Not tried on a real PC yet: the two steps of [Windows without Node.js](#windows-without-nodejs) as they are written here, installing in a normal PowerShell window, removing the panel or the plugin, 30 minutes of constant work, the [Your messages](#your-messages) section, and the fix above. The mod's own tests haven't run on that PC either, only on GitHub's Windows computers.

## Install

On Windows without Node.js or Git, go to [Windows without Node.js](#windows-without-nodejs). Otherwise you need:

- The Herdr desktop app.
- The `herdr-app` command. Check with `herdr-app status`, which must work while Herdr is open.
- [Node.js](https://nodejs.org) 20 or newer, and Git.
- Claude Code 2.1.333 or newer, only for the optional plugin that saves your plan limits (see [Plan limits plugin](#plan-limits-plugin)).

With Herdr open, run this in a terminal. On Windows, write `npm.cmd` instead of `npm`, as PowerShell refuses the short name on many PCs:

```sh
git clone https://github.com/nemesis312/bc-herdr-subagents.git
cd bc-herdr-subagents
npm run install-mods
```

There are no packages to install first, and Herdr doesn't need a restart.

The installer changes two things in Herdr's folder. That is `.config/herdr-app` in your home folder, on Windows `%USERPROFILE%\.config\herdr-app`:

1. Copies the mod to `mods/subagents`. If Windows marked the file `reader.ps1` as downloaded, it removes that mark from the copy, so that Windows lets it run.
2. Saves a backup of `keys.json`, then adds `cmd-shift-a` to it, or `ctrl-shift-a` on Windows. It adds only the key of your own system. If you already use that key, it is left alone and the installer says so.

Once `keys.json` has been edited, Herdr no longer adds new default shortcuts to it.

### Windows without Node.js

The panel needs neither Node.js nor Git. Only the optional [plan limits plugin](#plan-limits-plugin) needs Git.

You can ask Claude Code to do it: "Install this Herdr mod for me, following its RECIPE.md: https://github.com/nemesis312/bc-herdr-subagents". Or do it yourself, with nothing else to install:

**1. Download it.** Open Herdr once, so that its folders are there. Then open PowerShell from the Start menu, paste this and press Enter. It only downloads, and prints the folder where the files are:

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

If you see an error in red, stop here: nothing was installed.

**2. Look at the files, if you want.** They are in that folder, in `mods\subagents`. [Privacy](#privacy) says what they read. If you already have another mod called `subagents`, don't go on: the next step would replace its files.

**3. Copy it to Herdr.** In the same window:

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

It should print nothing. If it prints something about `Zone.Identifier`, Windows marked the file `reader.ps1` as downloaded and won't run it. This allows only that file:

```powershell
Unblock-File -LiteralPath (Join-Path $env:USERPROFILE ".config\herdr-app\mods\subagents\reader.ps1")
```

**4. Add the shortcut, if you want one.** Without it, the panel still opens from Herdr's command palette. This makes a copy of Herdr's shortcuts file and opens the original in Notepad:

```powershell
$keys = Join-Path $env:USERPROFILE ".config\herdr-app\keys.json"
Copy-Item -LiteralPath $keys "$keys.before-subagents"
notepad.exe $keys
```

If the file already has `ctrl-shift-a`, it is either this panel's or you use it for something else: close Notepad and leave it. Otherwise, add this line right below the one that says `"global": {`, and save:

```json
"ctrl-shift-a": "mod.open:subagents",
```

If `global` was empty, leave out the comma at the end. Don't copy the repo's whole `keys.json`: it also has the Mac's key, and you need only this one.

## Use

Press `Cmd+Shift+A` (`Ctrl+Shift+A` on Windows), or choose "Show subagents" in the command palette. The panel opens beside the terminal and the keyboard stays where it was. Do the same again to close it. Each tab has at most one panel.

On a Mac, if `Ctrl+Shift+A` opens the panel too, both lines of this mod's `keys.json` were added to yours. Programs in the terminal then don't receive that key. Remove the `ctrl-shift-a` line from `~/.config/herdr-app/keys.json` to get it back.

- Click a box for its caller, model, tokens and current tool.
- Each caller shows its working agents, plus up to 3 that finished in the last 5 minutes. The rest, also stopped ones, go into a "✓ 12 done" box: click it to open it, and **Fold done** at the top to close it.
- The color of the circle is the model. The bars show output tokens per model, split by agent.
- When the boxes don't fit side by side, they go in rows of 3 or 2 under their caller. An agent that called others gets its own row, with its agents right below. In a very narrow panel, the chart becomes an indented tree.
- With several Claude sessions in one tab, the panel shows the one you used last.

### What each box shows

Each agent's box has its model, effort, context and branch, for example `Sonnet 5.5 · high · CTX 129k`.

![Claude and five agents, three of them working: lines go from each caller to the agents it called, dashed while they are working, and each box has a model, effort, context and branch](docs/images/working.png)

*A made-up session.*

- Model, effort and context all come from the agent's last reply, so they change only when it replies again. Context is that reply's size in tokens, not a percentage.
- A part that isn't known is left out: no effort, no branch, or no context right after a compaction. Before the first reply, the box says it is waiting for it.
- The branch is the one in the agent's latest working folder. While an agent is working or quiet, it is checked again every few seconds, or every 30 on Windows. A finished agent keeps the last branch seen. Reopening the panel forgets it, except for agents whose own worktree is still there.
- Only agents that Claude Code runs in their own git worktree say "worktree" after the branch. If one ends without changing any files, Claude Code removes its worktree, and the branch's name from the agent's metadata. The box keeps both while the panel stays open. After reopening it, the box says only "worktree".
- The main session shows the current branch of its folder.

### Plan limits

This section shows your 5-hour and weekly limits: how much is used, how much remains, the time to reset and how old the reading is ("Updated 2m ago"). From 90% used, the bar changes color and the text warns. At 100% it says "Used up". Once a window has reset, its bar empties until Claude's next reply.

It needs the optional [plugin](#plan-limits-plugin). Without it, the section shows the install command, and the rest of the panel works as usual.

### Model usage

Output tokens per model, split by agent.

### Your messages

What you typed in the Claude Code session of the current tab, newest first, each with its time. Slash commands and `!` commands are there too, without their output.

This section is off by default, also if you update from a version without it. To turn it on, click the button at the top right of the panel and then the switch next to "Your messages".

- It lists the latest 5. **Show all** lists the rest, up to the last 200.
- Click a message to read it whole, and click it again to close it. **Copy**, below an open message, puts its text on the clipboard.
- After `/clear` the list starts again, because that is a new session.

**Messages show as plain text, also any password or key that you typed.** Keep that in mind when you share your screen or take a screenshot. Programs on your computer can also save a picture of Herdr's window with `herdr-app shot`, even when it is covered or minimized. [Privacy](#privacy) says what happens to the text.

### Settings

The button at the top right of the panel opens a list of the four sections: Agents, Plan limits, Model usage and Your messages, which is off by default. Switch each one on or off, move it up or down, or choose "Reset to default". Changes apply at once to every open panel and are remembered.

### Status

| Status | Meaning |
|---|---|
| Working | Active in the last 5 minutes |
| Quiet | Not finished, but no activity for 5 minutes. It may be a long command or a dead agent: Claude Code's files don't tell them apart |
| Done | Finished, with the time it took |
| Stopped | Stopped by you, or left unfinished when Claude was closed |

The main session is only Working or Idle.

Colors come from your Herdr theme.

### Limits

- Claude Code only, on the [systems above](#supported-systems).
- Sessions on remote machines aren't supported.
- Claude Code must use its default folder, `~/.claude`.
- It reads files that Claude Code doesn't document, so an update can break it. The panel then says "Can't read this session".
- On macOS it refreshes every 2 seconds while its tab is visible. On Windows it refreshes when something changes (see [On Windows](#on-windows)). Very large transcripts can refresh less often.
- Plan limits change only after Claude replies, so they can look frozen during a long turn. Check the age next to them.
- Accounts without plan limits, such as API keys, stay on "Waiting for Claude's next reply".
- With two Claude accounts on one computer, the account of the last reply is the one shown.
- If a setting moved Claude Code's plugin folder, the panel doesn't find the plugin's file. It looks in `~/.claude/plugins/data/bc-plan-limits-bc-herdr-subagents/`.
- An agent that works in a repo other than its folder shows its folder's branch, or none.

In [Your messages](#your-messages):

- A message over 10,000 bytes shows only its time and "Too long to show here", without Copy. An accented letter or a line break takes 2 bytes.
- If several Claude sessions may belong to the tab and the panel can't tell which one does, it says so and shows no messages. If there is only one, it counts as the tab's, also when you started it in tmux or an editor from that tab.
- Messages that other agents or terminals send with Herdr's `hc` are left out. With `notes = false` in `hc`'s settings they can't be told apart from yours, so they are listed too.
- Characters that could make a text look like another one show as "�". Copy gives the exact text.
- Some slash commands, such as `/exit`, may be missing, because Claude Code doesn't save them.
- Messages sent by other programs that drive Claude Code don't show.

### macOS asks about folders

To read an agent's branch, Herdr opens the agent's working folder. macOS may ask once for each protected place, such as Documents, Desktop or Downloads. If you refuse, only the branch is missing: everything else keeps working.

### On Windows

**What runs.** Windows PowerShell 5.1, which is part of Windows, runs one file of this mod, `reader.ps1`. It only reads, and you can open it in Notepad. Windows normally refuses script files, so the panel allows this one each time it runs it. No setting on your PC changes. If you or your company chose to forbid scripts, the panel respects that.

**Messages you may see,** and what to do:

| Message | What to do |
|---|---|
| "The subagents panel doesn't support WSL yet." | Herdr is set to use WSL. The panel works only with Claude Code installed directly on Windows. Plan limits and the settings still work |
| "This PC doesn't allow PowerShell scripts, so the panel can't read Claude Code's files." | You or your company chose this. On a company's PC, ask whoever manages it. The panel doesn't look for a way around |
| "Windows blocked one of this panel's files because it was downloaded. To allow only that file:" | Follow the four steps below the message. They allow that one file and nothing else |
| "Can't read this session." | Close the panel and open it again. If it stays, [report it](https://github.com/nemesis312/bc-herdr-subagents/issues) |

**Speed.** The panel reads only when something changed, and otherwise once a minute. After each read it rests twice as long as the read took, so on a slow PC changes show later instead of keeping the PC busy. On GitHub's computers, with 4 processors, a read usually took between half a second and 1 second, and up to about 2 the first time. It also rests at least 5 seconds, so that it doesn't fill [Windows' own log](#on-windows) too soon. The first change after a pause shows at once. While Claude works without a pause, a change should show within about 6 seconds, or 7 with reads of 1 second and 12 with reads of 3. Opening the panel, switching tabs and loading a large session don't wait for those 5 seconds.

**Repos on another computer.** If the working folder is on this PC but the repo's data is on another computer or a network drive, the panel shows no branch. The same happens when a link in the repo leads there. The rest of the panel works.

**Windows' own log.** Windows writes down each time PowerShell starts, in an event log called "Windows PowerShell". No program can switch that off for itself.

- *Measured on GitHub's Windows:* each start adds about 12 KB. What the panel writes there is only numbers: no folders, names or session IDs. While [Your messages](#your-messages) is on, there is also a switch that says so, `-Prompts`, and nothing of what you typed. The log keeps 15 MB unless someone changed it, and then drops the oldest entries.
- *Expected from that:* while Claude works without a pause, the panel starts PowerShell about every 6 seconds, which fills the log in about 2 hours of constant work. Older entries, also those of other programs, are then gone. Most people never look at this log. If you or your company need it, make it larger or close the panel when you don't use it.
- *Expected, but not tried:* some companies switch on "script block logging". Windows may then also log the text of `reader.ps1` and where it is, which usually includes your user name. Your prompts and Claude's answers aren't part of that text.

## Plan limits plugin

An optional Claude Code plugin, `bc-plan-limits`, saves your limits to a small file that the panel reads. Everything else in the panel works without it. It needs Claude Code 2.1.333 or newer.

**On Windows it needs Git,** because Claude Code downloads the plugin with it. Without Git, the command below stops with "Failed to clone marketplace repository: Command 'git' not found". Install it in PowerShell with `winget install --id Git.Git -e --source winget`, and then open a new PowerShell window, as the old one doesn't find it.

Install the plugin in a terminal:

```sh
claude plugin install bc-plan-limits --marketplace nemesis312/bc-herdr-subagents
```

Then start a new Claude Code session, or type `/reload-plugins` in an open one. The numbers appear after the next reply.

Update it:

```sh
claude plugin marketplace update bc-herdr-subagents
claude plugin update bc-plan-limits@bc-herdr-subagents
```

Then start a new session or type `/reload-plugins`.

Uninstall it:

```sh
claude plugin uninstall bc-plan-limits@bc-herdr-subagents
claude plugin marketplace remove bc-herdr-subagents
```

Uninstalling deletes the plugin's file. In other open Claude Code sessions, type `/reload-plugins` or close them.

## Privacy

The mod reads files that Claude Code already keeps in `~/.claude`. It never writes there, changes no Claude Code settings and makes no network requests. The plugin is separate: see below.

What the mod reads:

- Claude Code's list of open sessions, its transcripts and its agent metadata, in `~/.claude`.
- The working folders of the main session and of each active agent, to find their branches. Those folders stay inside the script. On macOS, the name Claude Code gives the project's folder, made from the one where the session started, also stays in the panel's memory and is never shown. The script looks for `.git` in each and in the folders above it, follows the folder a `gitdir:` line names when `.git` is a file, and reads `HEAD`. Only the branch name reaches the mod, without control characters and with a length limit.
- The plugin's file, if it is there.

What it takes from them:

- From the list of sessions: the session's ID, start time, kind and whether it is busy.
- From a transcript: message IDs, model names, effort, token counts, whether it was compacted, times and tool names, plus the file name for Read, Edit, Write and NotebookEdit. Message IDs stay in the script that filters the transcript. So do answers, the commands that Claude runs, and what you typed, with the one exception below.
- From agent metadata: the agent's type, its short task description, its model, its parent, whether it finished or was stopped, its worktree branch name if it has one, and whether that worktree was removed.
- From a Claude process, on macOS: only its Herdr terminal ID and when it started. The rest of the process's environment is never kept or logged. If several may be the tab's, also the numbers of all processes and of their parents.
- From Windows' list of processes: their numbers, their parents' numbers and when they started, to find the Claude of the tab. Never their environment or what they were started with.

**The exception: [Your messages](#your-messages).** Only while that section is on, the mod also takes what you typed in the tab's session, with the time and the number of images of each message. The text stays in the panel's memory, and turning the section off drops it. It is shown on the screen, and the start of each message, up to 100 characters, is also given to screen readers. It goes to the clipboard only when you click Copy. The mod never puts it in a program's arguments, a log, a file or the network.

It sends nothing anywhere. On Windows, if an agent works in a folder of another computer, the panel opens that folder to find its branch, as the agent itself does. [Windows' own log](#on-windows) notes each read, and whether Your messages is on, without private details.

What the plugin saves: one file, `~/.claude/plugins/data/bc-plan-limits-bc-herdr-subagents/plan-limits.json`, with a format version, the time of the reading, and for the 5-hour and weekly windows the percentage used and the reset time. It makes no network requests and doesn't slow Claude Code down. It stores no account, email, folder or session name.

The panel shows task names, branch names and plan usage, and with Your messages on, what you typed. Keep that in mind when you share your screen.

Herdr mods are not sandboxed. On macOS, this one runs `sh` with macOS's own tools, such as `ps`, `stat`, `grep`, `awk`, `tail` and `tr`, only to read. On Windows it runs PowerShell with [one file](mods/subagents/reader.ps1), also only to read.

## Update

In the folder where you cloned it, with Herdr open. On Windows, write `npm.cmd` instead of `npm`:

```sh
git pull
npm run install-mods
```

If you installed it [without Node.js](#windows-without-nodejs), do steps 1 to 3 again. The shortcut stays. Then close the panel and open it again.

To update the plugin, see [Plan limits plugin](#plan-limits-plugin).

## Uninstall

On Windows, `~` is your user folder. To open Herdr's folder, press Windows+R, paste `%USERPROFILE%\.config\herdr-app` and press Enter. Files ending in `.json` open in Notepad.

1. Close the panel in every tab.
2. Remove the `cmd-shift-a` line, or `ctrl-shift-a` on Windows, from `~/.config/herdr-app/keys.json`. If both are there with `mod.open:subagents`, remove both. Next to it are backups, named `keys.json.before-subagents` with or without a number after it: delete them if you don't need them.
3. Delete `~/.config/herdr-app/mods/subagents`.
4. Optional: with Herdr closed, remove the `subagents.sections` entry from `~/.config/herdr-app/shared.json`. It holds your section settings. Leaving it is harmless.
5. If you installed the plugin, uninstall it as shown in [Plan limits plugin](#plan-limits-plugin).

On Windows there is no script setting to undo. The entries in Windows' own log stay until newer ones replace them.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). This project is not affiliated with Herdr or Anthropic.
