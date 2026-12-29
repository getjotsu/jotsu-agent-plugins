# Using this plugin in Codex

The skills are shared with Claude Code. In Codex these rules replace theirs wherever they differ.

## Commands

The plugin's folder is two levels above the folder that holds the skill's `SKILL.md`. Where a skill writes
`${CLAUDE_PLUGIN_ROOT}`, put that folder's full path instead: Codex doesn't set the variable. The commands
(`jotsu-login`, `jotsu-create-app`, `jotsu-import-app`, `jotsu-template-update`, `jotsu-secret`,
`jotsu-plan-validate`, `jotsu-review-session`) are in its `cli/`, so run each like
`node "<plugin folder>/cli/jotsu-login" --check`. Don't copy or link them elsewhere. Never run anything in
the plugin's `scripts/`.

## The sandbox

Codex's usual sandbox blocks network access, local servers, Git commits and writes outside the
workspace, so these steps fail inside it. Ask to run them outside the sandbox from the start, saying
in a few words what each does:

- `jotsu-login` (also with `--check`), `jotsu-create-app`, `jotsu-import-app`, `jotsu-template-update` and
  `jotsu-secret`;
- `npm install`, `npm run dev`, `npm test`, `npm run deploy`, and `curl`, including to `localhost`;
- `gh`, and every `git` command that changes the repository or reaches a remote, such as `git add`,
  `git commit`, `git switch`, `git merge` and `git fetch`.

`jotsu-plan-validate` and `npm run typecheck` need no network; try them in the sandbox first. If the
person declines a step, stop and say what can't be done without it. Never change the person's Codex
sandbox, approval or network settings, and never suggest turning the sandbox off.

A "background command" in a skill is one you start and leave running while you go on: `jotsu-login` and
`jotsu-secret` until the person finishes in their browser, and the dev server.

## Jotsu's MCP tools

- The `jotsu` tools use `https://jotsu.com` only. For another Jotsu site, use the commands with `--url`
  and tell the person the tools don't cover it.
- They sign in with the key of the organization whose folder Codex was started in, else the only key
  saved. `JOTSU_ORG` and `JOTSU_API_KEY` don't reach them. With several organizations, ask the person to
  start Codex in that organization's folder.
- If they are missing or refused, sign the person in as the skill says, then ask them to start a new
  Codex session. There is no Reconnect step.
- They don't connect when `CODEX_HOME` moves Codex's folder away from `~/.codex`.
- Where a skill says to restart Claude Code, start a new Codex session instead.

## Not in Codex

- Skip `sessions.md`, `claude-desktop.md`, `.claude/launch.json` and the preview tool. Give the person the
  app's address instead.
- The `jotsu:goal-loop` and `jotsu:build-loop` skills depend on Claude Code's builder and reviewer agents and
  don't support Codex yet. If the person asks for one, or a skill tells you to offer or use one, say so.
  Don't run them another way. They can run in Claude Code: the plan is in the app's repository, so
  both tools read the same one.
