# Jotsu agent plugins

This repository holds Jotsu's plugin for AI coding agents: one plugin, for Claude Code and Codex,
for building Jotsu applications locally. Claude Code runs the product, goal and build loops on the
user's machine. Codex can create, run, plan, manage and deploy apps; its goal and build loops are
not supported yet. Jotsu provides accounts, environment variables, deployment and
the app runtime.

## Install in Claude Code

In Claude Code:

```text
/plugin marketplace add getjotsu/jotsu-agent-plugins
/plugin install jotsu@Jotsu
```

In the Claude desktop app, open **Settings → Plugins** (entering `/plugin` in the Code tab opens
it too), choose **Add → Add marketplace** and enter `getjotsu/jotsu-agent-plugins`. Then install
**Jotsu** from that marketplace's list, and start a new session to use it.

The marketplace was named `jotsu` before plugin 0.6.1. If you installed `jotsu@jotsu`, remove
that marketplace and add this one again, then install `jotsu@Jotsu`:

```text
/plugin marketplace remove jotsu
/plugin marketplace add getjotsu/jotsu-agent-plugins
/plugin install jotsu@Jotsu
```

## Install in Codex

In a terminal, then start a new Codex session:

```text
codex plugin marketplace add getjotsu/jotsu-agent-plugins
codex plugin add jotsu@Jotsu
```

Ask Codex to create a Jotsu app or list your Jotsu apps; it signs you in through the browser the first
time. What differs from Claude Code:

- Codex's sandbox blocks network access, local servers and Git commits, so Codex asks for approval to
  sign in, create an app, run it, commit and deploy.
- After the first sign-in, start a new session so the Jotsu tools connect.
- The Jotsu tools reach `https://jotsu.com` only. They use the key of the organization whose folder
  Codex was started in, else the only key saved; `JOTSU_URL`, `JOTSU_ORG` and `JOTSU_API_KEY` don't
  reach them.
- The tools need Codex's own folder at `~/.codex` (no `CODEX_HOME` elsewhere).

## Jotsu tools in Claude Code

The plugin connects Claude Code to Jotsu's MCP interface at `https://jotsu.com/mcp` (or
`$JOTSU_URL/mcp`) with the organization API key saved by `jotsu-login`. Claude can then list,
create and delete apps, manage their environment variables, check their deployment and give a
deployed app a custom domain (Pro). Start
Claude Code with `JOTSU_URL=http://localhost:5959` to use a local Jotsu site.

`jotsu-login` signs in through the browser: it opens Jotsu, the person chooses the organization
and approves, and Jotsu sends a new API key straight back to `jotsu-login` (a loopback
authorization with PKCE), so nobody copies a key. `jotsu-login --paste` takes a key pasted, hidden,
in the person's own terminal instead. It keeps one key per organization, under the organization's slug in
`~/.config/jotsu/credentials.json`; logging in with another organization's key adds it. A key saved
by an earlier version is moved under its organization at the next login. The plugin uses
`JOTSU_API_KEY` when set, else `--org <slug>`'s or `JOTSU_ORG`'s key, else that of the organization
whose folder it runs in (new apps go in `<organization slug>/<app>`), else the only one saved. With
several saved and none of those set, it stops and asks which. The MCP connection picks its key when
Claude Code starts, so start Claude Code from the organization's folder or with `JOTSU_ORG=<slug>`.

## Jotsu's documentation

The skills and the builder check Jotsu's public docs at `https://jotsu.com/docs` when a plan or task
depends on how the platform behaves. `plugins/jotsu/reference/docs.md` lists which page covers what;
update it when docs pages are added, moved or removed. The app's own `AGENTS.md` still decides how
its code is written.

## Secrets

`jotsu-secret <NAME>`, run in an app's folder, sets a secret (an API key, token or password) without
its value passing through the AI. It opens a one-time page on `127.0.0.1` where the person enters a
development value and a production value (or reuses the development value, or skips production).
The development value is written to the app's `.dev.vars`; the production value is saved in Jotsu
as a secret, which the deployed app picks up at its next deploy. The command prints only the name
and what it set, never a value. `jotsu-secret <NAME> --paste` asks the same questions, hidden, in the
person's own terminal. Names Jotsu manages (`APP_ID`, `JOTSU_URL`, `JWT_SECRET`, `JOTSU_API_KEY` and
the bindings) are refused. Asking Claude to "set DUFFEL_API_KEY" opens the form. A session that was
open while the plugin was updated keeps the old skills: start a new one after updating.

In the Claude desktop app, the skills name each session after its app (`Customer App`, then
`Customer App / Plan the roadmap` and so on) and file it in a sidebar section named after the app's
organization.

## Layout

- `.claude-plugin/marketplace.json`: the marketplace definition, which Codex reads too.
- `plugins/jotsu/`: the plugin (skills, agents, hooks and MCP configuration). Codex uses its
  `.codex-plugin/` manifest and MCP file, and the same skills.

## Loop state

An app's roadmap and goals live in its own repository as typed JSON:

- `artifacts/plan/roadmap.json`: the vision, whether the person approved the
  roadmap, the ordered goals and the current goal
  ([schema](plugins/jotsu/schemas/roadmap.schema.json)).
- `artifacts/plan/goals/<nn>-<slug>.json`: one goal's contract summary,
  acceptance scenarios and tasks ([schema](plugins/jotsu/schemas/goal.schema.json)).

`jotsu-plan-validate [app-directory]` (in the plugin's `bin/`, on Claude Code's
path while the plugin is enabled) checks both against their schemas and the
rules across them: at most one active goal and a current goal that has started, task and scenario ids owned by their goal,
dependencies that exist and form no cycle, and statuses that agree. It needs
only Node.

## Development

```bash
npm test
npm run validate
```
