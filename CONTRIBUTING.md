# Contributing

Thanks for helping. The mod is still being built, following the [v1 plan](docs/plan-v1.md) and the [v2 plan](docs/plan-v2.md). Please open an issue before you write code, so we can agree on the approach.

## Set up

1. Fork the repo and clone your fork.
2. Create a branch from `main`.
3. Run `npm test`. There is nothing to install first.

Herdr's own reference for writing mods is on your machine, matched to your version: `~/.config/herdr-app/AGENTS.md` and `herdr.d.ts`.

## Where things are

The [v1 plan](docs/plan-v1.md#files) and the [v2 plan](docs/plan-v2.md#files) list every file and what it does. What reads Claude Code's files, and the lines it must print, are in [the reader](docs/reader.md). Tests of the mod are in `test/`. The plugin is in `claude-plugin/`, with its own tests in `claude-plugin/tests/`.

## Before you open a pull request

Run `npm test`. CI can't run Herdr, so it only runs the tests, on Linux and on Windows, and a syntax check. Each system runs the tests of its own reader. If your change affects what the mod does in the app, also run `herdr-app check mods/subagents` and try it in Herdr.

`npm test` runs only the mod's tests (`test/*.test.js`), not the plugin's. If you change the Claude Code plugin, also run `claude plugin test claude-plugin` and `claude plugin validate claude-plugin`. They need Claude Code on your machine, so CI doesn't run them.

Please keep to these rules:

- The panel stays read-only. It never writes to `~/.claude`, and adds no hooks or settings to Claude Code.
- The plugin is the only part that listens to Claude Code's events and writes in `~/.claude`, and only its one file in its own data folder. It saves only a format version, the time of the reading, and each window's percentage and reset time: no account, email, folder or session name. It makes no network requests, and it must never slow Claude Code down: a failed save is dropped.
- Nothing else from a transcript or a process's environment may leave the shell script: no prompts, answers, commands or environment values. A test checks this.
- Validate IDs before using them in a path, and pass them to the shell as arguments. Never paste them into a script.
- When Claude Code's files can't be understood, say so. Never show zeros instead.
- No runtime dependencies.
- Put logic that doesn't need Herdr in a file without Herdr imports, with a test.
- Tests use made-up sessions. Never commit text from a real transcript, or screenshots that show private paths, names, tasks or projects.

## Pull request rules

A pull request needs a passing `test` check and an approval from @nemesis312. Pull requests are squashed into one commit, so write the title as a [conventional commit](https://www.conventionalcommits.org), such as `fix: keep finished agents folded`.

Keep each pull request to one change. By contributing, you agree that your work is released under the [MIT license](LICENSE).

## Security

Please don't report vulnerabilities in a public issue. Use [private reporting](https://github.com/nemesis312/bc-herdr-subagents/security/advisories/new) instead.
