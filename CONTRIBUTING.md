# Contributing

Thanks for helping. The mod is still being built, following the [v1 plan](docs/plan-v1.md), the [v2 plan](docs/plan-v2.md), the [v3 plan](docs/plan-v3.md) and the [Windows plan](docs/plan-windows.md). Please open an issue before you write code, so we can agree on the approach.

## Set up

1. Fork the repo and clone your fork.
2. Create a branch from `main`.
3. Run `npm test`. There is nothing to install first.

Herdr's own reference for writing mods is on your machine, matched to your version: `AGENTS.md` and `herdr.d.ts` in `~/.config/herdr-app`, or `%USERPROFILE%\.config\herdr-app` on Windows.

## Where things are

The [v1 plan](docs/plan-v1.md#files), the [v2 plan](docs/plan-v2.md#files) and the [v3 plan](docs/plan-v3.md#files) list the files of those versions and what they do. [RECIPE.md](RECIPE.md#built-from) has them all, also those for Windows. What reads Claude Code's files, and the lines it must print, are in [the reader](docs/reader.md). Tests of the mod are in `test/`. The plugin is in `claude-plugin/`, with its own tests in `claude-plugin/tests/`.

## Before you open a pull request

Run `npm test`. CI can't run Herdr, so it only runs the tests, on Linux and on Windows, and a syntax check. Each system runs the tests of its own reader, and skips those of the other: the real `reader.ps1` only runs on Windows, with PowerShell 5.1. A few tests run only on GitHub, as they change the PC for a moment. If your change affects what the mod does in the app, also run `herdr-app check mods/subagents` and try it in Herdr.

`npm test` runs only the mod's tests (`test/*.test.js`), not the plugin's. If you change the Claude Code plugin, also run `claude plugin test claude-plugin` and `claude plugin validate claude-plugin`. They need Claude Code on your machine, so CI doesn't run them.

Please keep to these rules:

- The panel stays read-only. It never writes to `~/.claude`, and adds no hooks or settings to Claude Code.
- The plugin is the only part that listens to Claude Code's events and writes in `~/.claude`, and only its one file in its own data folder. It saves only a format version, the time of the reading, and each window's percentage and reset time: no account, email, folder or session name. It makes no network requests, and it must never slow Claude Code down: a failed save is dropped.
- Nothing else from a transcript or a process's environment may leave the script that reads it, `script.js` on macOS or `reader.ps1` on Windows: no prompts, answers, commands or environment values. A test checks this.
- The one exception is "Your messages", which is off by default. Only while it is on, what the person typed may leave the script, for [the panel's memory and the screen](docs/reader.md#privacy). The start of each message is also in its button's accessible name, and only a click on Copy puts one on the clipboard. It never goes into arguments, logs, errors, files or the network. A test checks that nothing is read or kept while it's off.
- Validate IDs before using them in a path, and pass them to the shell as arguments. Never paste them into a script. On Windows, only numbers and the switch `-Prompts` may be arguments, as [Windows logs them](docs/reader.md#what-windows-logs): no folders, names, IDs or text.
- `reader.ps1` has only ASCII characters, and downloads, compiles and writes nothing.
- The steps for Windows are in the README and in RECIPE.md. Keep them the same: a test compares them, and CI runs them.
- When Claude Code's files can't be understood, say so. Never show zeros instead.
- No runtime dependencies.
- Put logic that doesn't need Herdr in a file without Herdr imports, with a test.
- Tests use made-up sessions. Never commit text from a real transcript, or screenshots that show private paths, names, tasks or projects.

## Pull request rules

A pull request needs a passing `test` check and an approval from @nemesis312. Pull requests are squashed into one commit, so write the title as a [conventional commit](https://www.conventionalcommits.org), such as `fix: keep finished agents folded`.

Keep each pull request to one change. By contributing, you agree that your work is released under the [MIT license](LICENSE).

## Security

Please don't report vulnerabilities in a public issue. Use [private reporting](https://github.com/nemesis312/bc-herdr-subagents/security/advisories/new) instead.
