# AGENTS.md

Guidance for AI coding agents working in this repository. Read `README.md` for
what the plugin does for its users; this file covers how to change it.

## What this repo is

A Claude Code plugin marketplace (`.claude-plugin/marketplace.json`) that
publishes one plugin, `jotsu` (`plugins/jotsu/`). The plugin runs the product,
goal and build loops for Jotsu apps on the user's machine. The loop state lives
in each app's own repository, under `artifacts/plan/`, not in this repo.

## Layout

```text
.claude-plugin/marketplace.json     Marketplace definition; lists the plugins and their source paths
plugins/jotsu/
  .claude-plugin/plugin.json        Plugin manifest (name, version, description)
  bin/jotsu-plan-validate           CLI; on the user's PATH while the plugin is enabled
  lib/plan-validate.mjs             Schema checks plus the rules across roadmap and goal files
  lib/json-schema.mjs               Minimal JSON Schema 2020-12 validator (only the keywords we use)
  schemas/roadmap.schema.json       Schema for artifacts/plan/roadmap.json
  schemas/goal.schema.json          Schema for artifacts/plan/goals/<nn>-<slug>.json
  test/*.test.mjs                   node:test suites
```

Skills, agents, hooks and MCP configuration go in the standard Claude Code
plugin locations under `plugins/jotsu/` (`skills/`, `agents/`, `hooks/`,
`.mcp.json`). None exist yet.

## Hard rules

- **No runtime dependencies.** The plugin runs on users' machines with only
  Node. Use only `node:` built-ins; don't add packages to `package.json` or
  vendor libraries. That's why `json-schema.mjs` exists.
- **ES modules, no build step.** Write plain `.mjs` that Node runs as is. No
  TypeScript, bundlers or transpilers.
- **The CLI stays a thin wrapper.** Put logic in `lib/` so it can be tested.
  `bin/` scripts parse arguments, call into `lib/`, print the result and set
  the exit code (0 valid, 1 invalid, 2 the tool itself failed). Keep them
  executable (`chmod +x`) with a `#!/usr/bin/env node` shebang.
- **Resolve paths from the module, not the cwd.** Use
  `fileURLToPath(import.meta.url)`. The CLI runs from inside app repositories.

## Changing the plan schemas

The schemas, the validator and the README describe one format; keep them in
step.

- `json-schema.mjs` supports only the keywords listed in its `SUPPORTED` set
  and throws on anything else. If a schema needs a new keyword, implement it
  there, with tests, in the same change.
- Rules that span records (one current goal, id ownership such as `G1-T2` and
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
  (semver). Bump it in any change users should receive.
- Keep the plugin `description` the same in `plugin.json` and
  `marketplace.json`.

## Before you finish

1. `npm test` passes.
2. `npm run validate` passes (when plugin files changed).
3. README and this file still match the code.
