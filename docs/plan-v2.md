# bc-herdr-subagents: v2 plan

Status: **approved 2026-12-14**. Written the same day against Herdr app 0.1.21 and Claude Code 2.1.346 on macOS. It builds on [plan-v1.md](plan-v1.md): everything there still holds unless this plan says otherwise.

## Goal

Each agent's box also says which model it runs, with how much effort, how full its context is and on which branch. A new section shows how much of the Claude plan is used. You choose which sections to see, and in what order.

### In v2

- In every box: model, effort, context in tokens ("CTX 129k") and branch.
- A "Plan limits" section: the 5-hour and weekly windows, with used, remaining, time to reset and the age of the reading.
- An optional Claude Code plugin in this repo, which saves those limits for the panel.
- Settings: each section can be turned off and moved up or down. The choice is remembered and applies to every panel.

### Not in v2

Context as a percentage, dragging sections, warnings or notifications outside the panel, per-model limits, avatars, the other panels listed in v1, and publishing to the Herdr gallery or to a Claude plugin directory.

## What we know

Measured on 2026-12-14 on one Mac with a Max plan.

| Fact | Evidence |
|---|---|
| Assistant lines carry the effort used | `effort` matched the request in 180 of 181 recent transcripts. The other had neither. Some models and versions before 2.1.219 don't record it |
| The last reply gives the context size | Input + cache read + cache creation + output equals Claude Code's own figure in 265 of 265 finished subagents |
| A percentage would be misleading | Claude Code measures against a limit it doesn't save anywhere dependable |
| `gitBranch` in transcripts is not the agent's branch | It describes the folder where the session started. It was wrong for 54 of 54 agents in worktrees |
| The agent's latest folder is often outside any repo | 14 of 24 subagents in this project |
| Nothing fresh on disk has the plan limits | The only copy is written by `/usage`, and it was 9 days old |
| A plugin can save them | A prototype did, with the same numbers as the status line after each of 3 turns, no permission prompt and no extra request |
| The limits are up to date when a turn ends | In both turns that moved them, Claude Code's own figures (`$.session.usage()`) already had those of the reply. In 5 turns, asking took 0 to 14 ms and sent no request |
| Several sessions can write the same file | 6,000 saves from 2 sessions: none failed and none was ever half-written |

Not known yet: what a reading looks like when a window resets or reaches 100%, with an API key, or on a Team or Enterprise account.

## How it works

```
transcript (.jsonl) ──► model, effort, context
        └─► latest folder ──► .git/HEAD ──► branch      its own script; the folder never leaves the shell

Claude Code ──► plugin bc-plan-limits ──► plan-limits.json ──► panel        optional
```

### Design decisions

1. **The panel never needs the plugin.** Without it, everything but Plan limits works, and that section says how to install it.
2. **A plugin, not the status line.** Other people may have another status line script, or none.
3. **The branch comes from reading `.git/HEAD`, without running git.** On a Mac without Apple's developer tools, `git` opens an install dialog. Reading the file also can't run anything a repo has configured.
4. **The branch has its own script, with a 2-second limit.** It reads regular files only. If only its shell is stopped, each program it leaves behind ends after 2 seconds of CPU, or 10 for the script that reads tokens. If it fails, the rest of the panel isn't affected; decision 5 says what shows.
5. **An agent's branch is followed only while it is working or quiet,** then kept under the agent's ID, because its transcript moves after `/clear`. One that ended while the panel wasn't watching keeps the last branch seen, or has none: its folder may have changed branch since. Reopening the panel forgets the branches of finished agents. The main session always shows its folder's current branch. The agent may have moved, so a folder that can't be read clears the branch at once, and one that doesn't answer in time clears it the second time in a row. Both are then asked about less and less often, from every minute to every 5.
6. **Worktrees.** An agent whose `meta.json` has `worktreeBranch` shows the branch read live, or else that name. Only these say "worktree".
7. **An agent's working folder stays in the shell.** Only the branch name reaches the mod, without control characters and with a length limit.
8. **The box describes the last reply:** model, effort and context all come from it, so they always belong together. In v1 the model was the one with the most output. Usage totals don't change.
9. **What isn't known is left out.** No effort, no branch, or no context right after a compaction: that part of the line disappears. Before the first reply, the line says "waiting for first reply".
10. **The plugin's file holds only** a format version, the time of the reading, and each window's percentage and reset time. No account, email, folders or session names.
11. **An old reading is never shown as current.** The plugin saves one only after a reply in its own session, with the time and the figures of that moment, however long saving takes. The figures it finds when it loads may be hours old, so it never saves them. Nor does it save a reading dated in the future, after the clock goes back. The section shows the age, and hides a percentage once its window has reset.
12. **Plan limits and settings work without a session.** Messages such as "No Claude Code session in this tab" move inside the Agents section. The mod reads the limits file with Herdr's own file function, not through the collector.
13. **Section settings live in Herdr's shared state,** under one key. Herdr's `localStorage` would give each tab its own settings. Unknown sections are ignored and new ones are added at the end, so updates don't break saved settings. By default all three are on, in this order: Agents, Plan limits, Model usage.

Two of v1's statements change. "No Claude Code hooks" and "never writes to `~/.claude`" still hold for the panel, but the optional plugin does both: it listens to Claude Code's events and saves its one file in its own folder there.

### Plan limits: what the section says

| Situation | Shown |
|---|---|
| A reading | Two bars, and "Updated 2m ago" |
| 90% used or more | The theme's `blocked` colour, a warning sign and "Nearly used up, 6% remaining" |
| 100% used | "Used up" instead |
| The window has reset since the reading | Empty bar, "Reset 20m ago. New numbers after Claude's next reply." |
| Every window in the reading has reset | Also "If this doesn't change, check that the plugin is on." |
| Only one window in the reading | Only its bar |
| No reset time in the reading | The bar without it, hidden once the reading is older than the window itself. With no bar left, "New numbers after Claude's next reply." and the line about the plugin |
| No file | The install command, with a Copy button. It runs in a terminal, and then needs a new Claude Code session or `/reload-plugins` |
| Plugin installed, nothing read yet, or a reading dated in the future | "Waiting for Claude's next reply. Accounts without plan limits, such as API keys, stay like this." |
| A file it can't understand | "Can't read the plan limits. Update the plugin or the mod." |

The plugin saves a "waiting" mark when it starts with no file. Used is rounded first, and remaining is 100 minus that, so they always add up. From 99% up to just under 100% it stays at 99, so it never says "Used up" while something is left. Ages and times to reset move on with the clock's minute, so a reset can show up to a minute late.

### Differences from the mockup

- The mockup has a separate message for API keys. Here it is part of "waiting", because a failed turn and an account without limits look alike.
- The "used up", "can't read" and "check that the plugin is on" messages are new.
- The install command runs in a terminal instead of inside Claude Code: it works without an open session and asks nothing.
- The real colours come from the user's Herdr theme. The mockup's light theme is approximate.

## Files

| Path | Change |
|---|---|
| `mods/subagents/script.js` | Also reads the last reply's model, effort and context, and compactions. A second, separate script reads branches |
| `mods/subagents/collect.js`, `model.js` | Carry the new fields, and apply decisions 4 to 8 |
| `mods/subagents/branches.js` | New. Decides when each agent's branch is looked up, and keeps the last one seen. No Herdr imports |
| `mods/subagents/place.js` | New sizes: boxes of 204 to 240 by 96, 92 high in the tree, and a "done" box of 36. Also decides what scrolls |
| `mods/subagents/chart.js`, `labels.js` | Draw and write the new lines |
| `mods/subagents/limits.js` | New. Decides what the section says from a reading and the time. No Herdr imports |
| `mods/subagents/plan.js` | New. Draws the section |
| `mods/subagents/sections.js` | New. Order and visibility: read, move, switch, reset. No Herdr imports |
| `mods/subagents/settings.js` | New. Draws the settings list |
| `mods/subagents/head.js` | New. Draws the sections' headings and the small buttons |
| `mods/subagents/main.js` | Draws the sections in the chosen order, with or without a session, and reads the limits file |
| `mods/subagents/*.svg` | New. Branch, warning, settings and arrow icons |
| `claude-plugin/` | New. The plugin |
| `.claude-plugin/marketplace.json` | New. Lets Claude Code install the plugin from this repo |
| `test/`, `package.json` | Tests for the mod. `npm test` runs only these, so it doesn't pick up the plugin's |

## Tasks

Points are in brackets. Total: 23.

### 1. Collect the new agent data [5]

- [x] First, find out whether reading `.git/HEAD` in Documents, Desktop and Downloads opens a macOS permission dialog. Documents doesn't on this Mac, because Herdr already has permission. Desktop and Downloads probably do, once each: there was no dialog to see, but Herdr has no recorded permission for them. The user chose to allow it (2026-12-14).
- [x] A folder waiting for that permission, or denied it, doesn't hold up other agents' branches and isn't asked about over and over.
- [x] Model, effort and context come from the last real reply. Synthetic messages are ignored.
- [x] After a compaction, there is no context until the next reply.
- [x] The branch is right in a repo, a subfolder, a submodule and a worktree, with absolute and relative `gitdir:` lines, and in folders with spaces, quotes, backslashes and accents.
- [x] There is no branch on a detached HEAD, outside any repo, or where Git keeps only a placeholder in `HEAD` (reftable).
- [x] A branch lookup that hangs or fails doesn't affect the tokens or the rest of the panel.
- [x] Decision 5 holds when the agent ends while its tab is hidden, after `/clear`, when Claude is closed with it running, and when the panel is reopened.
- [x] A test proves that the agent's working folder never appears in the output or in an error message.
- [x] Results match a full JSON parse on 10 real sessions, and v1's speed limits still hold: first load under 3 s, refreshes under 0.3 s.
- [x] A line with 1 MB of numbers or backslashes is read in under 0.3 s.

### 2. Show it in the boxes and details [5]

- [x] Boxes have the two new lines, like the mockup. A long branch is cut before "worktree" is.
- [x] The details row also has effort, branch and context.
- [x] Boxes don't overlap and square lines don't cross them, at 280, 480, 720 and 1200 px, with the new sizes and the low "done" box.
- [x] Missing values leave no gaps or stray separators.

### 3. Sections and settings [3]

- [x] A button at the top right opens the list: a switch and up/down buttons per section, and "Reset to default".
- [x] Changes apply at once, in every open panel, and survive closing the panel and restarting Herdr.
- [x] With every section off, the panel says so and the button stays.
- [x] Damaged or old saved settings fall back safely.
- [x] Scrolling still works in every order, at 400, 560 and 700 px high, with settings open and with Agents off. The whole panel scrolls when the chart would get less than about 200 px.
- [x] Settings and Plan limits work with no Claude in the tab, with a remote one, and with an unreadable session.

### 4. The plugin [3]

- [x] First, a real install from a local copy of this repo, with your OK, to confirm its data folder, that it can write there without a permission prompt, and whether uninstalling deletes it. The file is `plugins/data/bc-plan-limits-bc-herdr-subagents/plan-limits.json` inside Claude Code's folder. Updating keeps it and uninstalling deletes it.
- [x] Saves a reading after each reply, in one atomic step. Claude Code doesn't wait for it, and a failed save is ignored.
- [x] Reloading plugins in a session that has been idle doesn't replace a newer reading from another one.
- [x] The newest reading wins when several sessions are open.
- [x] Saves only if its data folder still exists, so a session left open can't bring the file back after an uninstall.
- [x] States the minimum Claude Code version, in the plugin and the README: 2.1.333, or newer if the real install shows it. 2.1.332 refuses to install it and 2.1.334 runs it. From a local folder, Claude Code only warns.
- [x] `claude plugin test` and `claude plugin validate` pass. They run on your Mac, because CI doesn't have Claude Code.

### 5. Plan limits section [3]

- [x] Every row of the table above, tested with made-up readings.
- [x] Used and remaining always add up to 100, also with decimals.
- [x] The age and the time to reset move on together while Claude is idle, with one redraw a minute at most.
- [x] The panel goes on reading when the computer's clock goes back, and never reads the limits file twice at once.
- [x] Copy puts the install command on the clipboard.

### 6. Review and documentation [2]

- [x] Code review and security review of the mod and the plugin, with their findings fixed. Security looks at: folders and `gitdir:` paths taken from files, the branch name, error messages, what the plugin writes, and uninstalling.
- [x] README: new screenshot with made-up data, settings, plugin install, update and uninstall, and what the plugin saves.

### 7. Live check [2]

- [x] Model, effort, context and branch of real agents, compared with Claude Code's own output, including one in a worktree.
- [x] Plan limits match the status line.
- [x] The plugin is removed with a second session open, and the panel goes back to the install message.
- [x] Two sessions at once, and the light theme. Both were left over from v1.
- [x] Left open for 30 minutes with no errors in `herdr-app status`.

Seen live: when an agent ends without changing its worktree, Claude Code deletes that worktree and its name from the agent's metadata. The box then keeps the branch, without "worktree". Fixed [later](plan-windows.md#7-live-check-on-the-pc-3).

## Order

1, then 2 and 3. You try those in Herdr. Then 4, 5, 6 and 7. The plugin comes late because only Plan limits depends on it.

All work happens on a local branch. Nothing is pushed, and nothing is installed in Herdr or Claude Code, without asking you first. Other people can install the plugin only once this is on GitHub.

## Risks

| Risk | What we do |
|---|---|
| Claude Code changes its plugin API or files | Both readers check a format version or shape, and say when they can't read |
| The limits look frozen during a long turn | The section shows the reading's age |
| A turn refused at the limit ends as an error | Known limit: the plugin doesn't save after a failed turn, because Claude Code doesn't say whether its figures are from the refusal or from an earlier reply. So the panel may stay just under 100% until the next reply, or until the window resets |
| Two Claude accounts on one Mac | Known limit: the latest reading wins. Told in the README |
| An agent works in a repo other than its folder | Known limit: it shows its folder's branch, or none |
| macOS asks for permission to read a repo's folder | Accepted: once per folder, such as Desktop or Downloads. Explained in the README. If denied, there is no branch |
| Claude Code's plugin folder was moved with a setting | Known limit: Plan limits won't find its file. Told in the README |
| Bigger boxes make busy sessions taller | The chart already scrolls and folds finished agents |

## Decided with the user

1. Context in tokens only, without a percentage.
2. The limits must not depend on the status line.
3. The branch shows in every folder, even if macOS asks for permission the first time.
4. The mockup's layout, approved on 2026-12-14, with the warning from 90% used and "Waiting for Claude's next reply." before the first reading.
