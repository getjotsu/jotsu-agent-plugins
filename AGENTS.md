# AGENTS.md

Guidance for AI coding agents working in this repository. Read `README.md` for
what the plugin does for its users; this file covers how to change it.

## What this repo is

A plugin marketplace for Claude Code and Codex, `Jotsu` (`.claude-plugin/marketplace.json`, which both
read), that publishes one plugin, `jotsu` (`plugins/jotsu/`), installed as `jotsu@Jotsu`. The plugin runs the product,
goal and build loops for Jotsu apps on the user's machine. The loop state lives
in each app's own repository, under `artifacts/plan/`, not in this repo.

## Layout

```text
LICENSE                             MIT
.claude-plugin/marketplace.json     Marketplace definition; lists the plugins and their source paths
plugins/jotsu/
  .claude-plugin/plugin.json        Plugin manifest (name, displayName, version, description, icon, license,
                                    privacy and terms URLs; the plugin directory requires the license)
  .codex-plugin/plugin.json         Codex's manifest; Codex reads it instead of .claude-plugin/plugin.json
  .codex-plugin/mcp.json            Jotsu's MCP interface for Codex, with the headers helper at its versioned install path
  assets/icon-square.svg            The same logo on a square canvas, for Codex
  assets/icon.svg                   Jotsu's logo, the manifest's icon (read only by Anthropic's plugin directory)
  cli/                              CLIs the skills run by full path (never a top-level bin/, see Hard rules):
    jotsu-plan-validate               check an app's loop state
    jotsu-login                       save a Jotsu API key per organization: approved in the browser, or --paste (hidden)
    jotsu-create-app                  create an app in Jotsu and set up its local repository
    jotsu-import-app                  clone an existing app's Git repository and connect it to its Jotsu app
    jotsu-review-session              mint a local test-user session for the builder and reviewer
    jotsu-secret                      set a secret's dev value in .dev.vars and its production value in Jotsu,
                                      entered in a local browser form, or with --paste (hidden)
    jotsu-template-update             prepare the latest version of an app's template as a commit to merge
  lib/                              the logic behind each CLI (plan-validate, json-schema, create-app
                                    (runs `jotsu clone`), import-app, jotsu-credentials, browser-login, review-session,
                                    app-secret, template-update, external-programs, local-only, mcp-headers,
                                    agent-name)
  scripts/jotsu-mcp-headers         headers helper for .mcp.json and .codex-plugin/mcp.json; skills never run it
  schemas/roadmap.schema.json       Schema for artifacts/plan/roadmap.json
  schemas/goal.schema.json          Schema for artifacts/plan/goals/<nn>-<slug>.json
  skills/                           sign-in, create-app, import-app, product-loop, goal-loop, build-loop,
                                    manage-app, update-app, deploy
  .mcp.json                         Claude Code's connection to Jotsu's MCP interface at ${JOTSU_URL:-https://jotsu.com}/mcp
  agents/                           builder, reviewer
  reference/local-mode.md           how local work differs from the templates' hosted rules
  reference/codex.md                what Codex does differently; every skill sends Codex here first
  reference/claude-desktop.md       a new app's preview entry, Browser pane and session move (Claude Code only)
  reference/docs.md                 how to find a page of Jotsu's public docs (from the site's llms.txt; keep no
                                    page list here), and which source wins
  reference/sessions.md             naming an app's sessions and filing them in its sidebar section (desktop app)
  test/*.test.mjs                   node:test suites
```

Hooks go in the standard Claude Code plugin location, `plugins/jotsu/hooks/`. None exist yet.

## Hard rules

- **Never handle the person's API key in the conversation.** Only `jotsu-login`
  receives it: from Jotsu's `/api/cli/token` after the person approves in their
  browser (`lib/browser-login.mjs`; Claude Code may run this, since the key is
  never printed), or with `--paste` from the person's own terminal. Other CLIs
  read the saved file or `JOTSU_API_KEY` and never print it. The one exception is
  `scripts/jotsu-mcp-headers`, which writes the key to Claude Code or Codex as
  the MCP headers helper; keep it out of `cli/`, and never have a skill run it. Choose a saved
  key only through `selectApiKey`, which never falls back to another
  organization's key.
- **Never handle an app's secret values in the conversation either.** `jotsu-secret`
  takes them from the person's browser (or `--paste` in their terminal), writes
  `.dev.vars` and Jotsu itself, and prints only names. Skills send secrets through
  it, never through `set_environment_variable`; keep values out of its output,
  pages' error text and exceptions.
- **Imported repositories are not trusted with the key until checked.** `import-app` sends the key only
  to the site the person named, never one the repository names, and refuses a repository that tracks
  `.env` or `.dev.vars`. It writes the same local files as `jotsu clone` (`writeLocalEnvironment` in
  `@jotsu/cli`); keep the two in step.
- **No runtime dependencies.** The plugin runs on users' machines with only
  Node. Use only `node:` built-ins; don't add packages to `package.json` or
  vendor libraries. That's why `json-schema.mjs` exists.
- **ES modules, no build step.** Write plain `.mjs` that Node runs as is. No
  TypeScript, bundlers or transpilers.
- **No top-level `bin/` in the plugin.** claude.ai and the desktop app's **Add marketplace** refuse a
  plugin that has one, saying only "1 plugin failed validation"; `claude plugin validate` doesn't
  catch it (`test/packaging.test.mjs` does). Commands live in `cli/`, on no PATH, so every skill and
  agent says to run them as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"`. Claude Code fills that
  variable in only in skills and agents, not in `reference/` files.
- **The CLI stays a thin wrapper.** Put logic in `lib/` so it can be tested.
  `cli/` scripts parse arguments, call into `lib/`, print the result and set
  the exit code (0 valid, 1 invalid, 2 the tool itself failed). Keep them
  executable (`chmod +x`) with a `#!/usr/bin/env node` shebang.
- **Start programs without a shell, on Windows too.** There `npm` and `npx` are `.cmd` files Node can't start,
  and `unzip` is missing: get their command from `lib/external-programs.mjs`, and add other programs that differ
  there. `git` and `gh` are ordinary executables.
- **Resolve paths from the module, not the cwd.** Use
  `fileURLToPath(import.meta.url)`. The CLI runs from inside app repositories.

## Supporting Claude Code and Codex

- The skills, `cli/`, `lib/`, schemas and marketplace are shared. Don't fork a skill per tool: put what
  only Codex needs in `reference/codex.md`, and what only the Claude desktop app needs in
  `reference/claude-desktop.md` or `reference/sessions.md`.
- In skills, name plugin files relative to the skill's folder (`../../reference/docs.md`). Codex doesn't
  expand `${CLAUDE_PLUGIN_ROOT}`, so skills use it only to run a command
  (`node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"`), and `reference/codex.md` tells Codex what to put there.
  `agents/*.md` and `.mcp.json`, which only Claude Code loads, can use it freely.
- `reference/codex.md` lists the commands and which need to run outside Codex's sandbox; add a new one there.
- Codex runs the MCP headers helper through a shell in the session's folder with a stripped environment
  (`HOME` and `PATH`, but no `CODEX_HOME` or `JOTSU_*`) and gives it no plugin path. So
  `.codex-plugin/mcp.json` spells out the install path, including the marketplace's name and the version.
- The plugin also loads in Claude's chat, Cowork and cloud sessions, where it can't work. Every skill starts with
  the same "Check where you are running first" paragraph, inline because chat may not reach `reference/` files, and
  the commands that need the person's computer call `requireLocalSession()` (`npm test` checks both).
- Text for the person says "the AI", or names the tool with `agentName()`, never "Claude" outright.
- Codex doesn't run plugin agents, so the goal and build loops are Claude Code only for now.

## Template updates

- `lib/template-update.mjs` must change a downloaded template exactly as `jotsu clone` does (`@jotsu/cli`'s
  `updateWranglerBindings` and `setAppName`). A difference shows up in every app as a template change or a false
  conflict, so change both together.
- Template commits are found again by their subject and `Jotsu-Template-Archive` trailer. Keep both readable by later
  versions.

## Changing the plan schemas

The schemas, the validator and the README describe one format; keep them in
step.

- `json-schema.mjs` supports only the keywords listed in its `SUPPORTED` set
  and throws on anything else. If a schema needs a new keyword, implement it
  there, with tests, in the same change.
- Rules that span records (at most one active goal and a started current goal, id ownership such as `G1-T2` and
  `G1-A1`, dependencies that exist and don't cycle, statuses that agree between
  roadmap and goal files, goal file names matching their id) belong in
  `plan-validate.mjs`, not the schemas.
- Error messages take the form `<file>: <path or subject>: <message>` and
  should tell the user how to fix the problem.
- Both schemas pin `schemaVersion` to `1`. A change that would invalidate
  existing apps' plan files is breaking: bump `schemaVersion`, and decide how
  older files are handled, before merging.
- Update the README's "Loop state" section when the format or the rules change.

## Tests

- Run `npm test` (`node --test plugins/jotsu/test/`) after every change.
- Tests run the real CLI against temporary app directories built from a valid
  fixture (`validPlan()` in `plan-validate.test.mjs`). For each new rule, add a
  case that breaks the fixture in one way and asserts the exact error.
- Clean up temporary directories, and don't write into the repo during tests.

## Validating the plugin

Run `npm run validate` (`claude plugin validate .`) after changing
`marketplace.json`, `plugin.json`, or any skill, agent, hook or MCP file.

## Versioning

- `plugins/jotsu/.claude-plugin/plugin.json` holds the plugin's version
  (semver). Bump it in any change users should receive, together with the version in
  `.codex-plugin/plugin.json` and in the path in `.codex-plugin/mcp.json` (`npm test` checks they agree).
- Keep the plugin `description` and `displayName` ("Jotsu") the same in
  both `plugin.json` files and `marketplace.json`. `name` stays lowercase `jotsu`: it is
  the install ID and the skills' prefix (`jotsu:create-app`). The marketplace's
  `name` is `Jotsu` (it has no display name); renaming it again breaks
  existing installs, which then have to add the marketplace again.

## Before you finish

1. `npm test` passes.
2. `npm run validate` passes (when plugin files changed).
3. README and this file still match the code.
