---
name: create-app
description: Create a new Jotsu app and run it locally. Use when the person asks for a new Jotsu app, wants to start an app from a Jotsu template, or asks to set up and run a Jotsu app on this machine.
---

# Create and run a Jotsu app

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

This creates the app in the person's Jotsu account, sets up its local Git repository from a Jotsu
template, and runs it at `http://localhost:5173`. Jotsu stores no source code. The local repository
is the app's source.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

Never ask the person to paste their API key into the conversation. Never print, read or commit it,
or the app's `.env` and `.dev.vars`, which hold it and the app's signing secret.

## 1. Choose the name and template

Ask for the app's name, and which template to start from if the request doesn't say:

| Template | Starts as |
| --- | --- |
| `internal-app` | A signed-in workspace for a team (the default). |
| `customer-app` | A public site with a signed-in customer area. |
| `customer-crm`, `issue-tracker`, `inventory-manager`, `finance-dashboard`, `documentation-site`, `saas-storefront` | A ready-made example of that kind of app, built on one of the two above. |

If the person is unsure which fits, compare them with the docs page on choosing a
template, found as `../../reference/docs.md` explains.

The Jotsu site is `https://jotsu.com` unless the person names another. A local Jotsu site is
usually `http://localhost:5959`; pass it as `--url` to every command below.

## 2. Make sure Node is ready

The templates need Node `^22.22.0`, `^24` or `>=26`. Each shell command you run starts fresh, so a
version only counts once it is the default.

- Run `node --version`. If it satisfies the range, go on.
- Otherwise use the person's version manager if one is installed, and make the version the default:
  `fnm install 24 && fnm default 24`, `nvm install 24 && nvm alias default 24`, `volta install node@24`
  or `mise use -g node@24`.
- If none is installed, ask before installing one. Suggest `fnm` (`brew install fnm`, or its
  official installer), then tell the person it takes effect in new terminals and add its shell
  setup only with their agreement. Don't use `sudo` or replace a system Node.
- Run `node --version` again in a new command. If it still doesn't satisfy the range, run the
  remaining Node commands through the manager (for example `fnm exec --using 24 -- <command>`).

## 3. Make sure Jotsu accepts the person's key

Follow the `jotsu:sign-in` skill (`../../skills/sign-in/SKILL.md`), then come back here. It checks for a
saved key and, without a valid one, signs the person in through their own browser. If the person has
keys for several organizations and the request doesn't say which, ask which the app belongs to.

## 4. Make sure port 5173 is free

Run `lsof -nP -iTCP:5173 -sTCP:LISTEN`. If anything is listening, stop and tell the person what it
is (the command and folder from `lsof` and `ps`). The app's sign-in only accepts
`http://localhost:5173`, so that server has to stop first. A local Jotsu site uses 5173 for its
marketing site by default; restart it with another `MARKETING_PORT`.

## 5. Create the app and its repository

From the folder that should hold the person's Jotsu apps, such as `~/Projects` (not inside another Git
repository):

```bash
node "${CLAUDE_PLUGIN_ROOT}/cli/jotsu-create-app" --title "<name>" --template <template> [--org <slug>] [--url <site>] [--dir <folder>]
```

If the app's code is already in a Git repository, such as a teammate's on GitHub, use the
`jotsu:import-app` skill instead: the command below starts from a fresh template.

If the app already exists in Jotsu but has no code yet (for example made with the `jotsu` MCP tool `create_app`), set
it up with `jotsu-create-app --app <id> [--org <slug>] [--url <site>]` instead; don't create it again.

On success it prints `App ID: <id>` and `Folder: <full path>`, the app's local repository.

It first checks that `@jotsu/cli` can run. Then it creates the app in Jotsu, with its
development database, key-value store, storage and sign-in client. Then `jotsu clone` (from `@jotsu/cli`):

- downloads the template into a new folder;
- writes the Cloudflare bindings, `.env` and `.dev.vars` (git-ignored, readable only by the person);
- installs dependencies and applies local migrations;
- type-checks and builds the app;
- makes the initial Git commit.

`JOTSU_CLI=<path>/dist/cli.js` uses a locally built `@jotsu/cli` instead of npm's.

Without `--dir`, the app goes in `<organization>/<app>`: a folder named after the API key's
organization's slug, holding the app's folder (the title's a–z letters and digits in lowercase,
joined by dashes, or the app ID if it has none). Run from inside the organization's folder, it
doesn't add another. `--dir <folder>` sets the app's folder exactly, with no organization folder.
If the app's folder already has files, or `@jotsu/cli` can't be found, the command stops before
Jotsu creates anything; choose another `--dir` or fix the cause.

If setup fails after Jotsu created the app, the message names the app ID and the folder. Fix the
cause, remove the folder setup created, then set up the same app again with the command the message
gives: `jotsu-create-app --app <id> [--url <site>] --dir <folder>`. If the failure is unclear, ask the
person whether to delete the app in Jotsu and start over.

## 6. Start the dev server and report

You own the dev server locally; this overrides the template's hosted rule "Codex must never start
the dev server".

In Claude Code, first give the app its preview entry, as `../../reference/claude-desktop.md` describes.

Start the server in the app folder as a background command, with its log where the template's
instructions look for it:

```bash
mkdir -p .jotsu && npm run dev > .jotsu/dev.log 2>&1
```

Wait for it with
`curl --retry-connrefused --retry 60 --retry-delay 2 -sf -o /dev/null http://localhost:5173`, and
read `.jotsu/dev.log` if that fails.

If you have the Claude desktop app's preview tool, open the running app with it, as that file describes.

Then tell the person:

- the app's name and Jotsu app ID;
- the folder (`<organization>/<app>` unless `--dir` was given) and its first commit;
- that it is running at **http://localhost:5173** (in the Browser pane, if you opened it there) and
  they can sign in with their Jotsu account.

## 7. Continue in the app's folder

Work on the app happens in its own folder:

- **In the Claude desktop app**, move, name and file this session as
  `../../reference/claude-desktop.md` describes.
- **Otherwise**, tell the person to open the folder in their coding agent (`cd <folder>`, then
  `claude` or `codex`, in a terminal) to keep working on the app there.

Once the app is running, offer to plan what it should do (the `jotsu:product-loop` skill).
