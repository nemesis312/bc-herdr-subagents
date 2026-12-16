# bc-herdr-subagents: Windows plan

Status: **approved 2026-12-15**, the day it was written. It brings the released v2 to Windows, before v3 ("Your messages") goes on. [plan-v2.md](plan-v2.md) still holds unless this plan says otherwise.

## Goal

On a Windows PC with Herdr and Claude Code, the panel shows the same as on a Mac: agents, details, branches, plan limits, model usage and settings.

### In this release

- Claude Code installed directly on Windows 10 or 11, with nothing else to install: no Git, WSL or newer PowerShell. Only the optional plan limits plugin needs Git, as Claude Code clones the repo to install it.
- A shortcut for Windows: `Ctrl+Shift+A`.
- A clear message when Herdr is set to use WSL.

### Not in this release

Claude Code inside WSL, which gets its own small release once it can be tested. Also v3's "Your messages", Linux desktops and ARM PCs. They may work, but nobody has checked.

## What we know

| Fact | Evidence |
|---|---|
| Herdr knows which session is in each tab | The terminal's `foreground.pid` is the name of a file in Claude Code's `sessions` folder. It matched 3 of 3 sessions on a Mac, and the only one on the test PC |
| There is a second way | Going up from the Claude process through its parents. On the PC, the terminal was 1 step up, and listing the processes took 108 ms |
| PowerShell 5.1 is enough | On the PC it started in about 120 ms, and accents and Chinese arrived intact |
| Nothing else can be counted on | The PC has no PowerShell 7, Git or `sh` |
| Windows refuses script files unless told otherwise | That is its default on home PCs. A program can allow them for one run, and a company's policy still wins |
| Windows reports changes to transcripts | 13 changes seen in 20 seconds |
| Session and agent files look the same | Same fields as on the Mac, except that the first agents seen had no `finished` or `worktreeBranch` yet |
| An agent's worktree can be removed when it ends | If it changed no files. Claude Code then writes the agent's `meta.json` anew, with `worktreeCleanlyRemoved` and without `worktreeBranch`. Seen on the PC, and in 2 files on a Mac. Neither those files nor the agents' transcripts have the branch any more |
| `pidDomain` holds the computer's name | It is `win32:` and the name. The mod doesn't need it, so it never reads it |
| Reading whole transcripts is fast enough | Measured on the PC with made-up data, counting PowerShell's start and 300 agents: 20 MB took 421 to 489 ms and 75 MB took 728 ms. PowerShell's start is about 155 ms of that, and the agents' small files about 85 |
| The finished reader's refreshes are as fast as what was measured | On GitHub's 4 processors, with 300 agents, start included: 0.9 s when a 20 MB transcript changed, 1.3 s for 75 MB and 0.6 s when nothing did. On the same kind of machine the first measurement took 1.1 and 1.6 s, about twice as long as on the PC. The first load, which also reads the agents' transcripts and asks whether scripts are allowed, takes 1.3 to 1.6 s and 1.6 to 2.1 s |
| Windows logs every start of PowerShell 5.1 | With its whole command line, 8 times per start, in an event log that is 15 MB by default. So the reader's has only numbers. [What it has](reader.md#what-windows-logs) |
| Herdr has all that task 4 needs | Read in its source: the two process numbers in `terminals()`, and a `watchFolder()` that can be cancelled. It rejects for a folder that isn't there |
| Installing the plugin needs Git | Found on the PC. Without it, `claude plugin install` stops with "Failed to clone marketplace repository: Command 'git' not found" |
| Calling a PowerShell function is slow | Some tenths of a millisecond each on GitHub's machine. Doing the work inside the loops made the refreshes up to 4 times as fast |

Not known yet: how long the reader itself takes on the PC, and on slower ones (this one has 32 processors). On one like GitHub's, a refresh passes 0.5 s. Also how antivirus programs other than Windows Security react to the reader. And what `procStart` looks like on Windows: Claude Code's program doesn't show it, so the reader compares `startedAt` with the time the process started.

## How it works

```
                  ┌─ macOS:   sh + awk scripts (as in v2) ─┐
panel ─► reader ──┤                                        ├─► the same lines ─► the same panel
                  └─ Windows: reader.ps1 ──────────────────┘
```

### Design decisions

1. **One reader per system, with the same output.** The printed lines are the contract. Parsing, drawing and settings don't know which system they are on.
2. **macOS doesn't change.** Its scripts and its way of finding the session stay as they are, so this release can't break them. There is one exception, decided on 2026-12-16: a first load that doesn't fit in one run says "Loading…", [as on Windows](reader.md#the-first-load-on-macos).
3. **Windows uses one read-only PowerShell 5.1 script, a file in the mod's folder.** Anyone can open and read it. It isn't encoded, downloads nothing and compiles nothing, because antivirus programs distrust that.
4. **The session comes from `foreground.pid`.** If that isn't a Claude session, for example with a shell inside another, the reader goes up from each Claude process to the tab's own process. It compares start times, so a reused process number can't show the wrong session: the process must have started before the session file says the session did, and every parent before its child. It never reads another process's environment or memory.
5. **It opens files without locking them,** so Claude Code can go on writing, renaming and deleting them.
6. **One PowerShell run per refresh, and only when something changed.** Herdr watches Claude Code's `sessions` and `projects` folders while the panel is visible, with a slow check in case a change is missed. Times and the "quiet" status move on without running anything. After each run it rests twice what the run took, and at least 5 seconds, so a slow PC shows changes later instead of working all the time, and Windows' log lasts about 2 hours of constant work. The rest is shorter while the person waits for something to appear. [The numbers](reader.md#when-it-runs-on-windows).
7. **Branches are looked up together, at most every 30 seconds** while agents work. A change of branch may take that long to show. An agent seen for the first time is looked up in that same run. Folders on the network, behind a symbolic link or kept only in the cloud are asked separately, so one that doesn't answer can't hold up the rest. Nothing in a repo, neither a `.git` file nor a link, leads the reader to another computer. A repo whose data is on another computer or a network drive than the working folder shows no branch.
8. **v2's privacy rules hold.** Prompts, answers, commands and working folders stay inside the script, and error messages carry no paths. What goes into the script has no folders, names or IDs either, as Windows logs it.
9. **The script is allowed for its own run only,** with PowerShell's `RemoteSigned` setting. Nothing on the PC changes. If a company's policy forbids scripts, or the person chose so for themselves or the PC, the panel says so and doesn't look for a way around. That takes one more start of PowerShell when the panel is opened, and none per refresh.
10. **Speed on Windows:** first load under 3 s, and refreshes under 0.5 s for transcripts up to 20 MB, on the PC where it was measured. The reader goes through the whole transcript line by line, the fastest of the four ways tried. It reads an agent's small file again only if it changed. What it must know goes in its command line as a few numbers, so it writes no file. Reading only what was added would save at most 160 ms at 20 MB, so it isn't worth the extra work now.

### What the panel says

| Situation | Shown |
|---|---|
| Herdr is set to use WSL | "The subagents panel doesn't support WSL yet." |
| Scripts are forbidden on this PC | "This PC doesn't allow PowerShell scripts, so the panel can't read Claude Code's files." |
| The script is blocked because it is marked as downloaded | "Windows blocked one of this panel's files because it was downloaded. To allow only that file:", and four steps with the folder to copy |
| Anything else | The same as in v2 |

## Tasks

Points are in brackets. Total: 28.

### 1. Measure first [2]

- [x] On the PC, with made-up transcripts of 1, 20 and 75 MB: reading everything, reading only what was added, and both with PowerShell's start included.
- [x] If 0.5 s can't be met, stop and decide with the user. It can.

### 2. Separate the reader [3]

- [x] The collector asks a reader for lists, transcripts and branches, and doesn't build shell commands itself.
- [x] The printed lines are written down as [a contract](reader.md): line endings, paths, times, file identity, escapes and exit codes.
- [x] The same made-up sessions and expected lines can test both readers.
- [x] On macOS every existing test passes, and the scripts don't change.

### 3. The Windows reader [8]

- [x] Gives the same results as the macOS reader for the same sessions: agents, status, model, effort, context, tokens and compactions.
- [x] Reads files that are being written, renamed or deleted, and half-written lines.
- [x] Accents, emoji, spaces, quotes and paths longer than 260 characters work, and so do sessions with 300 agents.
- [x] Branches are right in a repo, a subfolder, a submodule and a worktree, with `C:\`, `C:/` and relative `gitdir:` lines.
- [x] A network folder that doesn't answer doesn't hold up the rest.
- [x] It works with Windows' default settings, and it tells apart each reason it can be blocked. The messages are in task 5.
- [x] A test proves that no prompt, working folder or computer name leaves the script.

### 4. Find the session and refresh [5]

- [x] The right session with one Claude tab, two, none, after `/clear`, and with Claude started inside a second shell.
- [x] A process number reused by another program doesn't show an old session.
- [x] With Claude idle, PowerShell doesn't run more than once a minute. The first change after a pause shows within 3 s, and during constant work a change shows within about 6 s, or 10 s in a transcript over 20 MB. The last change is never left out. (The goal was 3 s always, until the user [decided otherwise](#decided-with-the-user).)
- [x] Times and "quiet" move on with nothing running and Plan limits off.
- [x] Watching stops when the panel is hidden or closed, and copes with Claude Code's folders not existing yet.

Checked by tests, with the real reader, processes and files on GitHub's Windows, and a made-up clock and watcher for the times. Two notes on the numbers: in a transcript over 20 MB, the 10 s are between reads, so a change can take that and the run itself, some 10.5 s, and up to 5 s more if smaller files change too. And showing the panel reads once, also with Claude idle, as nothing is watched while it's hidden.

Only a PC can confirm that Herdr itself gives the process numbers and reports the changes as its source says, how long a change takes with a real session, and what an idle Claude writes in `sessions`. That is part of task 7.

### 5. The panel on Windows [4]

- [x] The new messages, tested. With WSL on, nothing is run, and Plan limits and the settings still work.
- [x] `Ctrl+Shift+A` is set on Windows, and on the Mac `Cmd+Shift+A` still is. Neither is taken in Herdr's default shortcuts for any system. The mod's `keys.json` has both, because a mod has one for every system. Herdr's program never merges it: its instructions for agents say to add a mod's keys to the person's, so the recipe says to add only the key of their own system. An agent that adds both anyway gives a Mac `Ctrl+Shift+A` too, which then opens the panel instead of reaching the program in the terminal.
- [x] The installer works on Windows and macOS. The steps for people who install from the gallery work without Node or Git.
- [x] Plan limits looks for the plugin's file where Claude Code says it keeps it on every system, and the plugin saves by renaming a finished file, which Windows does in one step.

Checked by tests on both systems, with the installer in a temporary folder and a stand-in for the `herdr-app` command. The recipe's PowerShell steps run on GitHub's Windows as they are written, except that the download is a local file. The last box was only read in the code, with the plugin's own tests on a Mac. What needs Herdr or Claude Code on Windows is in task 7.

### 6. Automated tests, review and documentation [3]

- [x] GitHub runs the tests on Windows too, with PowerShell 5.1 and Windows' default script setting. Done in task 3.
- [x] Code review and security review, with their findings fixed.
- [x] README and RECIPE: supported systems, shortcut, what runs on Windows, and that WSL isn't supported yet.

The README says what was checked on a real PC, and what wasn't. Its own steps for Windows have run only in GitHub's tests, with a local file as the download, and nobody has followed the one that adds the shortcut by hand.

Links to another computer are tested with a shared folder of the same PC, which Windows follows like any other. A second computer, and what Windows sends to it, can't be tested on GitHub.

### 7. Live check on the PC [3]

The user tried the version `9d91b45` with Windows 11 Home, Windows PowerShell 5.1, Claude Code 2.1.345 and herdr-core 0.1.23. Where only a part of a box was seen, it stays open and says which.

On 2026-12-16 the final check was done on the PC (Windows 11 Home 10.0.26300, the rest as above), with the version `95d02c1`. All six of its steps passed, with one bug found, in the first box below. The repo's tests weren't run on that PC, only on GitHub's Windows.

- [x] Agents, model, effort, context and branch match Claude Code's own output, with an agent in a worktree and one that finished.
  The agent in a worktree showed its branch and "worktree" while it ran. Bug: when it ended without changes, the box dropped "worktree" and kept the branch.
- [ ] The fix for that bug, in a real session: "worktree" stays when the agent ends, and after reopening the panel the box says "worktree" without the branch.
  Not checked live, neither on the PC nor on the Mac. Only the automated tests cover it, and those of the real `reader.ps1` run on GitHub's Windows.
- [x] Two Claude tabs, the light and the dark theme, and Copy.
  In the final check, a person looked at the light theme, and the dark one was seen in screenshots.
- [x] `Ctrl+Shift+A` opens and closes it.
- [ ] Installing it with the recipe's steps and the real download, without Node or Git.
  Seen: it was installed with a real download of that exact version. With `95d02c1` it was updated through a PowerShell block, run from Claude Code's PowerShell tool: the files matched the commit, and `herdr-app check` passed. Not tried: the README's own two steps as they are written, a normal PowerShell window, and removing it.
- [x] With `reader.ps1` marked as downloaded, the steps in the panel can be followed as they are written, and then it works.
  A person followed the four steps, with Copy. The mark was gone afterwards.
- [ ] The plugin installs, saves and uninstalls, and Plan limits shows its numbers.
  Seen: it was installed, after installing Git, and the panel showed its numbers. Not tried: uninstalling it.
- [x] No console windows flash, and Windows Security doesn't complain.
- [ ] The first change after a pause shows within 3 s in a real session, one during constant work within about 6 s, and with Claude idle PowerShell runs at most once a minute.
  Seen with `95d02c1`: new agents appeared in under 1 s, the first tool within about 5.7 s, and Done within about 5.4 s and 0.6 s. While idle, the reader started about once a minute. None of the 46 starts in 32 minutes had the user name in its log entry. Not seen: changes during constant work, and that it is never more than once a minute: the 46 starts weren't split into idle and busy times.
- [x] Left open for 30 minutes with no errors in Herdr.
  From 08:33 to 09:05, mostly idle. Not tried: 30 minutes of constant work, and how fast that fills Windows' log.
- [ ] On the Mac, a quick look shows that nothing changed, except for "Loading…" in a first load that doesn't fit in one run.
  Seen: `95d02c1` was installed with `npm run install-mods`, and the user says it works. Not noted: a comparison with the version before, and "Loading…".

## Order

1 to 5, then you try it on the PC, then 6 and 7. The Windows tests on GitHub are set up during task 3, because nothing else here can run PowerShell 5.1.

Work happens on the branch `feat/windows`, which starts from v2. From task 3 on, GitHub's Windows tests need it on GitHub as a draft pull request, and your PC gets it from there. Anyone can see it, but the gallery only offers `main`, so nobody gets this version until you approve merging it. v3 then continues on top, and its new script needs a Windows version too.

## Risks

| Risk | What we do |
|---|---|
| PowerShell is slow with large transcripts, or on slower PCs | Measured in task 1. It runs in the background and only when something changed. If it's too slow for someone, reading only what was added is the next step |
| Antivirus blocks or slows the reader | A plain, readable script. Checked with Windows Security only: others are a known limit |
| Two readers drift apart | The same tests run against both |
| `foreground.pid` misses a Claude inside a second shell | Going up through the parent processes takes over |
| The PC has a newer Herdr than the Mac | Its versions are noted in the live check |

## Decided with the user

On 2026-12-15:

1. Windows goes before the rest of v3.
2. Native Windows now, WSL in a later release.
3. Tested on the user's own PC.

On 2026-12-16, after trying it there:

1. It reads less often on Windows: at least 5 s between two runs, instead of 1. Changes show in about 6 s during constant work, and the log lasts about 2 hours instead of 30 to 60 minutes.
2. On macOS too, a first load that doesn't fit in one run says "Loading…" instead of "Can't read this session."
