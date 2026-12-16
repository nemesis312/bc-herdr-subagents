# bc-herdr-subagents: v3 plan

Status: **approved 2026-12-15**. Written the same day against Herdr app 0.1.21 and Claude Code 2.1.346 on macOS. It builds on [plan-v2.md](plan-v2.md): everything there still holds unless this plan says otherwise.

On 2026-12-16 it moved on top of the [Windows support](plan-windows.md), and now covers [Windows too](#windows-too).

## Goal

A new "Your messages" section lists what you typed in the Claude Code session of the current tab, so you can find an earlier request, read it whole and copy it.

### In v3

- Your messages, slash commands and `!` shell commands, newest first, each with its time.
- A click opens the whole text, with a Copy button.
- The section is off until you turn it on in the panel's settings. It can be moved like the others.

### Not in v3

Messages from other sessions or projects, search, putting text back into Claude's prompt, Claude's answers, command output, images, and showing which message started which agent.

## What we know

Measured on 2026-12-15 on one Mac. Only shapes and counts were looked at, never the text.

| Fact | Evidence |
|---|---|
| Claude Code marks what a person typed | Those lines have `origin.kind` set to `human`. Agent reports, notifications and system reminders have another origin or none |
| The mark isn't new | Found in sessions from 2.1.197 to 2.1.346 |
| A message sent while Claude is working can be stored differently | Some are only in a `queued_command` attachment, also marked `human`. None of the 6 found was stored twice |
| Commands have no such mark | Slash commands start with `<command-name>` or `<command-message>`. Most are user lines, and a few are system lines of type `local_command`. `!` commands have `<bash-input>` |
| Some slash commands leave no trace | 10 of 27 weren't in the transcript: `/exit`, `/plugin`, `/plugins` and `/remote-control`. All 11 `!` commands were |
| `/clear` is recorded in the new session | It is that session's first entry |
| Messages are few and short | At most 31 in one of the last 60 sessions. Half were under 45 characters and 99% under about 3,200. The longest found had 4,789 |
| Not every marked message was typed | Herdr's `hc send` types messages from other terminals and agents into this one, as `<hc from="…">…</hc>`. 6 of 173 marked user lines were those |
| Claude Code adds its own text to some | A long paste is between `<pasted_content id="…">` tags (4 messages), and a reminder can have a text block of its own (2) |
| Messages can carry images | They are in the same line as the text, so a line can be very long |

Not known yet: how to show exactly two lines of a message. Herdr's kit can shorten one line, but has no setting for two.

## How it works

```
                        ┌─ macOS:   PROMPTS, a run of its own ────┐
transcript (.jsonl) ──► │                                         ├─► time, kind, text ──► "Your messages"
                        └─ Windows: the refresh, with -Prompts ───┘        only while the section is on
```

### Design decisions

1. **Off by default, for new and current users.** Today a section that isn't in the saved settings is turned on. Sections get their own default, and this one's is off. "Reset to default" turns it off again.
2. **While it is off, no message text is picked, printed or kept.** On macOS its script doesn't run, and on Windows the refresh isn't asked for it. Turning the section off drops the text in every panel, hidden ones too, and discards a read that is still going.
3. **On macOS it has its own script,** as branches do. On Windows it comes [with the refresh](#windows-too). If it fails or takes too long, only this section says so.
4. **Only the main session's transcript.** A subagent's prompts are written by Claude, not by you.
5. **The script picks the lines and passes on only the time, the kind and the text,** plus the number of images and whether the text is too long. Folders, images and command output stay in the shell. An image shows as "Image".
6. **What isn't known to be yours is left out.** A line needs the `human` mark or must start as one of the known command forms. The mark is checked first, so a message in which you typed one of those tags is still a message. A tool's output that contains them doesn't count. A message that is wholly an `<hc from=…>` note is left out too, also pasted or with space around it: another terminal sent it.
7. **Text is only ever text.** It is never run or turned into links, and control characters are removed, except line breaks and tabs. Direction controls and tag characters show as "�", so a text can't look like another one. Copy still gives them. A paste shows without Claude Code's tags and the blank lines at the ends.
8. **Limits:** the latest 200 messages, and 10,000 bytes each as stored, where an accented letter or a line break takes 2. A longer one shows only its time and "Too long to show here", without Copy. That is the limit the current scanner already has, and no real message reached it.
9. **The text stays in memory.** It isn't saved, logged or put in error messages. Only a click on Copy puts it on the clipboard, and its start is also in the accessible name of its button.
10. **It reads again only when the transcript changes,** with v2's rule for large files. One that can't be read is tried ever less often, up to every 5 minutes.
11. **The history is the session's.** It survives a compaction and a resume. After `/clear` it starts again, because that is a new session, and that first `/clear` isn't listed. Messages undone with a rewind stay in the list.
12. **Only this tab's session.** Programs started from a tab inherit its ID, so on macOS the process in front counts first, as on Windows. If nobody can tell which of several sessions is the tab's, none of them is read. [The reader](reader.md#which-session-is-the-terminals) has the rule.

### What the section says

| Situation | Shown |
|---|---|
| Messages | The latest 5, each on up to 2 lines with its time, and "Show all 31" |
| A click on one | The whole text, and Copy. Another click closes it |
| A command | In the monospaced font, with its `/` or `!` and what you typed after it |
| New message while one is open | The open one stays open |
| Nothing typed yet | "Nothing typed in this session yet." |
| No Claude in this tab | "No Claude Code session in this tab." |
| Several that may be this tab's | "Can't tell which Claude Code session is this tab's." |
| It can't be read, or nothing has the mark but there are messages that should | "Can't read your messages." The rest of the panel goes on |

### Windows too

v3 was planned for macOS before the mod ran on Windows. Both now have the same section, with the same messages. [The reader](reader.md#what-you-typed) has the contract.

- **When to read is shared,** and how to read is the reader's. `Prompts` has no shell or PowerShell in it.
- **On Windows it's the same run as the rest.** The refresh already reads the main transcript when it changes, so it picks the messages in that pass. A second start of PowerShell per change would fill Windows' log twice as fast.
- **It is asked for with a switch,** `-Prompts`, without any value. No text, path or ID is ever an argument.
- **Turning the section on starts one run,** which reads the transcript though it didn't change. After that there are no more runs than before.
- **A failure stays in the section.** Picking stops after 3 s or at any error, and the agents' lines are printed all the same. If a whole run fails, the next ones leave the messages out for a minute.
- **The text isn't decoded on the way.** Both scripts give it with the escapes that the file has, so the limit of 10,000 bytes and the text are the same to the byte.

Windows' own tests only run on GitHub, so the branch was pushed as a draft pull request. That made it public. `main` hasn't changed.

`PROMPTS` and `reader.ps1 -Prompts` print what was typed, once the section is turned on. CONTRIBUTING has it as the one exception to its rule that no prompts may leave the scripts.

## Files

| Path | Change |
|---|---|
| `mods/subagents/script.js` | A third script, which picks your messages. The shared scanner must also read a line's origin, attachments and text blocks, which it skips today |
| `mods/subagents/prompts.js` | New. When to read, parsing, and what each row says. The same on both systems. No Herdr imports |
| `mods/subagents/reader-mac.js` | `messages()`, which runs that script |
| `mods/subagents/reader-windows.js`, `reader.ps1` | The switch `-Prompts`, and picking the messages in the pass that reads the main transcript |
| `mods/subagents/watch.js` | Starts a run when the section is turned on |
| `docs/reader.md` | How a reader gives the messages, and the lines `P` and `M` |
| `mods/subagents/history.js` | New. Draws the section |
| `mods/subagents/sections.js` | The new section, and a default for each. Today "on" is assumed in three places |
| `mods/subagents/collect.js` | Keeps the session's `Prompts`, hands it the main transcript's path and stamp, and passes on what a refresh brings |
| `mods/subagents/session.js` | Which message is open, and dropping the text |
| `mods/subagents/main.js`, `head.js` | Draw the section. "Copied" must belong to one button: today there is one flag for the whole panel. Text buttons get accessible names |
| `test/` | Tests for all of it, with made-up transcripts. The test that nothing else leaves the shell stays for the other scripts, and the new one gets its own |
| `README.md`, `RECIPE.md`, `CONTRIBUTING.md` | The section, and the new privacy text. CONTRIBUTING's rule that prompts never leave the shell gets this one exception |

The plugin doesn't change.

## Tasks

Points are in brackets. Total: 23.

### 1. Read the messages [8]

- [x] A queued message stored twice would show once, told by its ID. Repeating the same text on purpose shows both.
- [x] The scripts from v2 give the same results with the extended scanner.
- [x] Finds normal messages, messages sent while Claude works, slash commands with their arguments, and `!` commands, in order.
- [x] Leaves out agent reports, notifications, reminders, compaction summaries, command output and subagent prompts.
- [x] Quotes, backslashes, accents, emoji and line breaks come out exactly as typed.
- [x] A tool result that contains a copy of a transcript adds nothing to the list.
- [x] A message with images keeps its text, and no image data leaves the shell.
- [x] The count matches a full JSON parse on 10 real sessions, comparing without printing any text.
- [x] Only time, kind and text leave the shell.
- [x] First load under 3 s. Refreshes under 0.3 s for transcripts up to 20 MB; larger ones are read less often, as in v2.

### 1b. The messages on Windows [5]

- [x] Both commits of v3 are on top of the Windows support, and the agents' scripts on macOS are the same, byte for byte.
- [x] `Prompts` is shared, and reading is behind the reader. The contract is written down.
- [x] With the section off, the runs of both systems have the same arguments and output as before, and no text is printed or kept.
- [x] Turning it off drops the text, and what a read that is still going finds.
- [x] Turned on while nothing changed, the transcript is read once. Also covered: over 20 MB, a first load in parts, another session, `/clear`, a transcript that moves and a hidden panel.
- [x] Messages that can't be read leave the agents alone.
- [x] `reader.ps1`'s own functions give the same as the macOS script for the same made-up sessions. Checked with PowerShell 7 in Docker and a stand-in for Windows' JSON library: `prompts.test.js`, and 10,000 random sessions with no difference.
- [ ] The same tests with the real reader on GitHub's Windows, with PowerShell 5.1 and Windows' JSON library. They run on the draft pull request. The first run failed in two tests that expected what macOS does, which are fixed.
- [ ] Its speed on Windows. In Docker, on a Mac, picking adds about 0.05 s to a 20 MB transcript and 0.05 to 0.15 s to one of 75 MB. With the section off nothing changes. `test/windows/speed.js` now times runs with and without the messages.

### 2. Show them [5]

- [ ] First, try the two-line preview in Herdr, also with line breaks. If it can't be done well, show one line. It's built, and waits for someone to look at it.
- [x] Every row of the table above, tested with made-up messages.
- [x] Copy gives the exact text, and only the button clicked says "Copied".
- [ ] Scrolling works with the section in any position, with a long message open, at 280 to 1200 px wide.
- [ ] Rows can be used from the keyboard and have accessible names, where Herdr allows it. The names are tested. The keyboard has to be tried.

Chosen while building it:

- **A preview is cut at the height of two lines, without "…".** Herdr's kit can only put "…" after one line. Line breaks show as spaces.
- **Several messages can be open.** If opening one closed another above it, the one you clicked would jump up.
- **While the section is on, the whole panel scrolls,** and the chart has no scroll of its own. Otherwise opening a message would stretch the chart above it and push the message away.
- **An open message stays listed** when newer ones push it out of the latest 5. "Show all 31" is in the heading, so it doesn't move. "Show all" closes nothing, and "Show last 5" closes what is open. With 200 messages it says "Show last 200", as there may be more.
- **Times are "14:05" today and "Dec 5, 14:05" before,** by the computer's clock.
- **An image alone, or a text that is too long, can't be clicked:** there is nothing more to show.

### 3. Off by default [1]

- [x] Off on a new install, and for people with settings saved by v2, whose order and choices don't change.
- [x] With the section off, a test proves that nothing is read for it on either system. The collector does its part since task 1b. Turning it off drops the text in every open panel, also in hidden ones and for other tabs, within half a second.
- [x] If the settings can't be read or are damaged, it's off. A hidden panel reads nothing.

### 4. Review and documentation [2]

- [x] Code review and security review, with their findings fixed. Security looks at text that reaches the panel, error messages, and anything that could show someone else's text as yours.
- [x] README, RECIPE and CONTRIBUTING no longer say that prompts never leave the script. They say what is read, when, and that it stays in memory.

### 5. Live check [2]

- [ ] The list matches what you typed in a real session, including a message sent while Claude works, `/reload-plugins` and a `!` command.
- [ ] `/clear`, a resumed session and two tabs each show the right history.
- [ ] Left open for 30 minutes with no errors in `herdr-app status`.

## Order

1, 1b, 3, 2, then you try it in Herdr, then 4 and 5. The section is off by default before it can show anything.

You run the installer. The work is in a draft pull request, pushed with your OK. Nothing goes to `main` without asking you first. The gallery copies from `main`, so a push there is the release.

## Risks

| Risk | What we do |
|---|---|
| A password or key you typed shows on screen | Off by default, only 2 lines per message until you click, and a warning in the README |
| Claude Code changes how it marks messages | If commands or messages can't be recognised, they are missing rather than wrong. Tests hold the known forms |
| Some slash commands never reach the transcript | Known limit, told in the README |
| Other programs that drive Claude Code don't set the mark | Known limit: their messages don't show |

## Decided with the user

On 2026-12-15:

1. Only the current tab's session.
2. A click expands the message and offers Copy. The panel stays read-only.
3. Slash commands and `!` commands are included, without their output.
4. Off by default.
