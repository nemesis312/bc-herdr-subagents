# bc-herdr-subagents: v3 plan

Status: **approved 2026-12-15**. Written the same day against Herdr app 0.1.21 and Claude Code 2.1.346 on macOS. It builds on [plan-v2.md](plan-v2.md): everything there still holds unless this plan says otherwise.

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
transcript (.jsonl) ──► prompts script ──► time, kind, text ──► "Your messages"      only while the section is on
```

### Design decisions

1. **Off by default, for new and current users.** Today a section that isn't in the saved settings is turned on. Sections get their own default, and this one's is off. "Reset to default" turns it off again.
2. **While it is off, no message text is read.** The script doesn't run. Turning the section off drops the text in every panel, hidden ones too, and discards a read that is still going.
3. **It has its own script,** as branches do. If it fails or takes too long, only this section says so.
4. **Only the main session's transcript.** A subagent's prompts are written by Claude, not by you.
5. **The script picks the lines and passes on only the time, the kind and the text,** plus the number of images and whether the text is too long. Folders, images and command output stay in the shell. An image shows as "Image".
6. **What isn't known to be yours is left out.** A line needs the `human` mark or must start as one of the known command forms. The mark is checked first, so a message in which you typed one of those tags is still a message. A tool's output that contains them doesn't count. A message that is wholly an `<hc from=…>` note is left out too: another terminal sent it.
7. **Text is only ever text.** It is never run or turned into links, and control characters are removed, except line breaks and tabs. A paste shows without Claude Code's tags and the blank lines at the ends.
8. **Limits:** the latest 200 messages, and 10,000 bytes each as stored, where an accented letter or a line break takes 2. A longer one shows only its time and "Too long to show here", without Copy. That is the limit the current scanner already has, and no real message reached it.
9. **The text stays in memory.** It isn't saved, logged or put in error messages.
10. **It reads again only when the transcript changes,** with v2's rule for large files.
11. **The history is the session's.** It survives a compaction and a resume. After `/clear` it starts again, because that is a new session, and that first `/clear` isn't listed. Messages undone with a rewind stay in the list.

### What the section says

| Situation | Shown |
|---|---|
| Messages | The latest 5, each on up to 2 lines with its time, and "Show all 31" |
| A click on one | The whole text, and Copy. Another click closes it |
| A command | In the monospaced font, with its `/` or `!` and what you typed after it |
| New message while one is open | The open one stays open |
| Nothing typed yet | "Nothing typed in this session yet." |
| No Claude in this tab | "No Claude Code session in this tab." |
| It can't be read, or nothing has the mark but there are messages that should | "Can't read your messages." The rest of the panel goes on |

## Files

| Path | Change |
|---|---|
| `mods/subagents/script.js` | A third script, which picks your messages. The shared scanner must also read a line's origin, attachments and text blocks, which it skips today |
| `mods/subagents/prompts.js` | New. When to read, parsing, and what each row says. No Herdr imports |
| `mods/subagents/history.js` | New. Draws the section |
| `mods/subagents/sections.js` | The new section, and a default for each. Today "on" is assumed in three places |
| `mods/subagents/collect.js` | Gives the new reader the main transcript's path and stamp |
| `mods/subagents/session.js` | Which message is open, and dropping the text |
| `mods/subagents/main.js`, `head.js` | Draw the section. "Copied" must belong to one button: today there is one flag for the whole panel. Text buttons get accessible names |
| `test/` | Tests for all of it, with made-up transcripts. The test that nothing else leaves the shell stays for the other scripts, and the new one gets its own |
| `README.md`, `RECIPE.md`, `CONTRIBUTING.md` | The section, and the new privacy text. CONTRIBUTING's rule that prompts never leave the shell gets this one exception |

The plugin doesn't change.

## Tasks

Points are in brackets. Total: 18.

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

### 2. Show them [5]

- [ ] First, try the two-line preview in Herdr, also with line breaks. If it can't be done well, show one line.
- [ ] Every row of the table above, tested with made-up messages.
- [ ] Copy gives the exact text, and only the button clicked says "Copied".
- [ ] Scrolling works with the section in any position, with a long message open, at 280 to 1200 px wide.
- [ ] Rows can be used from the keyboard and have accessible names, where Herdr allows it.

### 3. Off by default [1]

- [ ] Off on a new install, and for people with settings saved by v2, whose order and choices don't change.
- [ ] With the section off, a test proves the script never runs. Turning it off drops the text.

### 4. Review and documentation [2]

- [ ] Code review and security review, with their findings fixed. Security looks at text that reaches the panel, error messages, and anything that could show someone else's text as yours.
- [ ] README and RECIPE no longer say that prompts never leave the script. They say what is read, when, and that it stays in memory.

### 5. Live check [2]

- [ ] The list matches what you typed in a real session, including a message sent while Claude works, `/reload-plugins` and a `!` command.
- [ ] `/clear`, a resumed session and two tabs each show the right history.
- [ ] Left open for 30 minutes with no errors in `herdr-app status`.

## Order

1, 3, 2, then you try it in Herdr, then 4 and 5. The section is off by default before it can show anything.

All work happens on a local branch. You run the installer. Nothing is pushed without asking you first. The gallery copies from `main`, so a push there is the release.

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
