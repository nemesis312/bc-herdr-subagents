# bc-herdr-subagents

[![CI](https://github.com/nemesis312/bc-herdr-subagents/actions/workflows/ci.yml/badge.svg)](https://github.com/nemesis312/bc-herdr-subagents/actions/workflows/ci.yml)

A panel for the [Herdr](https://herdr.dev) desktop app that shows the subagents of the Claude Code session in the current tab: which ones are running, who called whom, which model, effort, context and branch each one has, how much of your plan limits is used, and how many tokens each model has used.

![The panel for a session with 33 finished agents: Claude's box with lines to its last two agents and to a box that says 31 done, the details of Claude, Plan limits with 28% and 10% used, and token bars per model](docs/images/panel.png)

*A real session: the one that built this version.*

## Install

You need:

- The Herdr desktop app on macOS. Built against version 0.1.21 and Claude Code 2.1.346.
- The `herdr-app` command. Check with `herdr-app status`, which must work while Herdr is open.
- [Node.js](https://nodejs.org) 20 or newer, and Git.
- Claude Code 2.1.333 or newer, only for the optional plugin that saves your plan limits (see [Plan limits plugin](#plan-limits-plugin)).

With Herdr open, run:

```sh
git clone https://github.com/nemesis312/bc-herdr-subagents.git
cd bc-herdr-subagents
npm run install-mods
```

There are no packages to install first, and Herdr doesn't need a restart.

The installer changes two things in `~/.config/herdr-app`:

1. Copies the mod to `mods/subagents`.
2. Saves a backup of `keys.json`, then adds `cmd-shift-a` to it, or `ctrl-shift-a` on Windows. If you already use that key, it is left alone and the installer says so.

Once `keys.json` has been edited, Herdr no longer adds new default shortcuts to it.

## Use

Press `Cmd+Shift+A` (`Ctrl+Shift+A` on Windows), or choose "Show subagents" in the command palette. The panel opens beside the terminal and the keyboard stays where it was. Do the same again to close it. Each tab has at most one panel.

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
- The branch is the one in the agent's latest working folder. While an agent is working or quiet, it is checked again every few seconds. A finished agent keeps the last branch seen. Reopening the panel forgets it, except for agents with their own worktree.
- Only agents that Claude Code runs in their own git worktree say "worktree" after the branch.
- The main session shows the current branch of its folder.

### Plan limits

This section shows your 5-hour and weekly limits: how much is used, how much remains, the time to reset and how old the reading is ("Updated 2m ago"). From 90% used, the bar changes color and the text warns. At 100% it says "Used up". Once a window has reset, its bar empties until Claude's next reply.

It needs the optional [plugin](#plan-limits-plugin). Without it, the section shows the install command, and the rest of the panel works as usual.

### Model usage

Output tokens per model, split by agent.

### Settings

The button at the top right of the panel opens a list of the three sections: Agents, Plan limits and Model usage. Switch each one on or off, move it up or down, or choose "Reset to default". Changes apply at once to every open panel and are remembered.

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

- macOS only, and Claude Code only.
- Sessions on remote machines aren't supported.
- Claude Code must use its default folder, `~/.claude`.
- It reads files that Claude Code doesn't document, so an update can break it. The panel then says "Can't read this session".
- It refreshes every 2 seconds while its tab is visible. Very large transcripts can refresh less often.
- Plan limits change only after Claude replies, so they can look frozen during a long turn. Check the age next to them.
- Accounts without plan limits, such as API keys, stay on "Waiting for Claude's next reply".
- With two Claude accounts on one Mac, the account of the last reply is the one shown.
- If a setting moved Claude Code's plugin folder, the panel doesn't find the plugin's file. It looks in `~/.claude/plugins/data/bc-plan-limits-bc-herdr-subagents/`.
- An agent that works in a repo other than its folder shows its folder's branch, or none.

### macOS asks about folders

To read an agent's branch, Herdr opens the agent's working folder. macOS may ask once for each protected place, such as Documents, Desktop or Downloads. If you refuse, only the branch is missing: everything else keeps working.

## Plan limits plugin

An optional Claude Code plugin, `bc-plan-limits`, saves your limits to a small file that the panel reads. Everything else in the panel works without it. It needs Claude Code 2.1.333 or newer.

Install it in a terminal:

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
- The working folders of the main session and of each active agent, to find their branches. Those folders stay inside the shell script. The script looks for `.git` in each and in the folders above it, follows the folder a `gitdir:` line names when `.git` is a file, and reads `HEAD`. Only the branch name reaches the mod, without control characters and with a length limit.
- The plugin's file, if it is there.

What it takes from them:

- From the list of sessions: the session's ID, start time, kind and whether it is busy.
- From a transcript: message IDs, model names, effort, token counts, whether it was compacted, times and tool names, plus the file name for Read, Edit, Write and NotebookEdit. Message IDs stay in the shell script that filters the transcript. Prompts, answers and commands never leave that script.
- From agent metadata: the agent's type, its short task description, its model, its parent, whether it finished or was stopped, and its worktree branch name if it has one.
- From a Claude process: only its Herdr terminal ID. The rest of the process's environment is never kept or logged.

It sends nothing anywhere.

What the plugin saves: one file, `~/.claude/plugins/data/bc-plan-limits-bc-herdr-subagents/plan-limits.json`, with a format version, the time of the reading, and for the 5-hour and weekly windows the percentage used and the reset time. It makes no network requests and doesn't slow Claude Code down. It stores no account, email, folder or session name.

The panel shows task names, branch names and plan usage. Keep that in mind when you share your screen.

Herdr mods are not sandboxed. This one runs `sh` with macOS's own tools, such as `ps`, `stat`, `grep`, `awk`, `tail` and `tr`, only to read.

## Update

```sh
git pull
npm run install-mods
```

To update the plugin, see [Plan limits plugin](#plan-limits-plugin).

## Uninstall

1. Close the panel in every tab.
2. Remove the `cmd-shift-a` line, or `ctrl-shift-a` on Windows, from `~/.config/herdr-app/keys.json`. The installer left backups next to it, named `keys.json.before-subagents-<time>`: delete them if you don't need them.
3. Delete `~/.config/herdr-app/mods/subagents`.
4. Optional: with Herdr closed, remove the `subagents.sections` entry from `~/.config/herdr-app/shared.json`. It holds your section settings. Leaving it is harmless.
5. If you installed the plugin, uninstall it as shown in [Plan limits plugin](#plan-limits-plugin).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). This project is not affiliated with Herdr or Anthropic.
