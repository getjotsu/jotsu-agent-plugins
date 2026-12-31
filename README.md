# Jotsu agent plugins

This repository holds Jotsu's plugin for AI coding agents: one plugin, for Claude Code and Codex,
for building Jotsu applications locally. Claude Code runs the product, goal and build loops on the
user's machine. Codex can create, run, plan, manage and deploy apps; its goal and build loops are
not supported yet. Jotsu provides accounts, environment variables, deployment and
the app runtime.

## Where it works

The plugin works only in a coding tool running on your own computer: Claude Code (the terminal, an IDE
or the Claude desktop app's **Code** tab with a local folder) or Codex. It creates the app's files there and runs the
app at `http://localhost:5173`. Claude's chat, Cowork and Claude Code's cloud sessions may list the
plugin, but it can't work in them; ask for something there and the AI says where to go instead.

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

Ask Codex to sign you in to Jotsu, create a Jotsu app or list your Jotsu apps; it signs you in through
the browser the first time. What differs from Claude Code:

- Codex's sandbox blocks network access, local servers and Git commits, so Codex asks for approval to
  sign in, create an app, run it, commit and deploy.
- After the first sign-in, start a new session so the Jotsu tools connect.
- The Jotsu tools reach `https://jotsu.com` only. They use the key of the organization whose folder
  Codex was started in, else the only key saved; `JOTSU_URL`, `JOTSU_ORG` and `JOTSU_API_KEY` don't
  reach them.
- The tools need Codex's own folder at `~/.codex` (no `CODEX_HOME` elsewhere).

## Windows

The plugin's commands are written to run on Windows without a shell, but haven't been tried on a Windows machine yet.
An app also needs a template that runs there: one made from an older template gets that by updating from it
(see "Updating an app from its template"). Until then, WSL is the safer choice.

## Jotsu tools in Claude Code

The plugin connects Claude Code to Jotsu's MCP interface at `https://jotsu.com/mcp` (or
`$JOTSU_URL/mcp`) with the organization API key saved by `jotsu-login`. Claude can then list,
create and delete apps, manage their environment variables, check their deployment and give a
deployed app a custom domain (Pro). Start
Claude Code with `JOTSU_URL=http://localhost:5959` to use a local Jotsu site.

Asking the AI to "sign me in to Jotsu" runs the `sign-in` skill, which runs `jotsu-login` and gives you
the address to open if your browser doesn't. You sign in on Jotsu's own page, in your own browser, with
Google, GitHub or a password; the AI never asks for your email or password.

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
depends on how the platform behaves. They find the page in the site's own list,
`https://jotsu.com/llms.txt`, by its description, so a new docs page needs no plugin release. The
app's own `AGENTS.md` still decides how its code is written.

## Importing an existing app

Asking the AI to "import our app from GitHub" runs the `import-app` skill, for an app a teammate built or one of your
own on a new computer. You need access to the repository on GitHub, and membership of the Jotsu organization that owns
the app; one doesn't give you the other.

`jotsu-import-app <owner/name or address>` does the work. It clones the repository with the access your machine already
has (`gh` when signed in, else git's own), finds the app from the `APP_ID` in its `wrangler.jsonc`, and checks that your
Jotsu key's organization owns it. Then it writes `.env` and `.dev.vars` with your own key, installs, creates an empty
local database, type-checks and builds. It changes no committed file and nothing in Jotsu, and lists the names of
secrets to set again for local use. `--branch`, `--dir`, `--org` and `--url` choose the branch, folder, organization and
Jotsu site. It refuses a repository that has `.env` or `.dev.vars` committed, or that isn't a Jotsu app. Import only
repositories you trust: their code runs on your machine with your key.

## Updating an app from its template

An app starts as a copy of a Jotsu template. Asking the AI to "pull in the latest template changes" runs the
`update-app` skill, which merges what the template has gained since, keeps the app's own changes, and leaves the result
on a `template-update` branch to try before accepting.

`jotsu-template-update`, run in the app's folder, does the preparation. It downloads the latest template, gives it the
app's name and bindings, and records it as a commit whose parent is the template version the app has now: the last
update, or the app's first commit. It prints the changed files, conflicts and migrations, and touches neither the
branch nor the files. `--base <commit>` names the starting version when it is another commit. Merge updates without
squashing or rebasing, so the next one can find them. It needs `git` 2.38 or newer, and `unzip`
(on Windows, the `tar.exe` that Windows 10 and later include).

## Secrets

`jotsu-secret <NAME>`, run in an app's folder, sets a secret (an API key, token or password) without
its value passing through the AI. It opens a one-time page on `127.0.0.1` where the person enters a
development value and a production value (or reuses the development value, or skips production).
The development value is written to the app's `.dev.vars`; the production value is saved in Jotsu
as a secret, which the deployed app picks up at its next deploy. The command prints only the name
and what it set, never a value. `jotsu-secret <NAME> --paste` asks the same questions, hidden, in the
person's own terminal. Names Jotsu manages (`APP_ID`, `JOTSU_URL`, `JWT_SECRET`, `JOTSU_API_KEY` and
the bindings) are refused. Asking the AI to "set DUFFEL_API_KEY" opens the form. A session that was
open while the plugin was updated keeps the old skills: start a new one after updating.

In the Claude desktop app, the skills name each session after its app (`Customer App`, then
`Customer App / Plan the roadmap` and so on) and file it in the app's sidebar section,
`Acme Inc / Customer App`. A section you rename keeps being used.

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

`jotsu-plan-validate [app-directory]` (in the plugin's `cli/`, like the other
`jotsu-*` commands the AI runs) checks both against their schemas and the
rules across them: at most one active goal and a current goal that has started, task and scenario ids owned by their goal,
dependencies that exist and form no cycle, and statuses that agree. It needs
only Node.

## Development

```bash
npm test
npm run validate
```
