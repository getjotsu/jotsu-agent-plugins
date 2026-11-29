---
name: create-app
description: Create a new Jotsu app and run it locally. Use when the person asks for a new Jotsu app, wants to start an app from a Jotsu template, or asks to set up and run a Jotsu app on this machine.
---

# Create and run a Jotsu app

This creates the app in the person's Jotsu account, sets up its local Git repository from a Jotsu
template, and runs it at `http://localhost:5173`. Jotsu stores no source code. The local repository
is the app's source.

## 1. Choose the name and template

Ask for the app's name, and which template to start from if the request doesn't say:

| Template | Starts as |
| --- | --- |
| `internal-app` | A signed-in workspace for a team (the default). |
| `customer-app` | A public site with a signed-in customer area. |
| `customer-crm`, `issue-tracker`, `inventory-manager`, `finance-dashboard`, `documentation-site`, `saas-storefront` | A ready-made example of that kind of app, built on one of the two above. |

Ask which Jotsu site to use only if the person mentions one. The default is `https://jotsu.com`. A
local Jotsu site is usually `http://localhost:5959`; pass it as `--url`.

## 2. Make sure Jotsu can be reached with the person's key

Never ask the person to paste their API key into the conversation, and never print, log or commit
it. The key is saved on their machine by `jotsu-login`, which they run themselves:

- Run `jotsu-create-app` (step 4). If it says there is no API key, ask the person to run
  `jotsu-login` in their own terminal, adding `--url <site>` for a site other than jotsu.com, and
  to tell you when it's done.
- An API key can be created at `<site>/settings/api-keys`.

## 3. Make sure Node is ready

The templates need Node `^22.22.0`, `^24` or `>=26` (`engines` in the template's `package.json`).

- Run `node --version`. If it satisfies the range, continue.
- Otherwise use the person's version manager, if one is installed (`fnm`, `nvm`, `volta`, `mise` or
  `asdf`). For example, `fnm install 24 && fnm use 24`, or `nvm install 24 && nvm use 24`.
- If none is installed, ask before installing one. Suggest `fnm`, installed per user with Homebrew
  (`brew install fnm`) or its official installer. Don't use `sudo` or replace a system Node.

## 4. Create the app and its repository

From the folder that should contain the new app (not inside another Git repository):

```bash
jotsu-create-app --title "<name>" --template <template> [--url <site>] [--dir <folder>]
```

This creates the app in Jotsu, with its development database, key-value store, storage and sign-in
client. It then runs `@jotsu/create-app`, which:

- downloads the template into a new folder;
- writes the Cloudflare bindings and `.env` (git-ignored);
- installs dependencies and applies local migrations;
- type-checks and builds the app;
- makes the initial Git commit.

`JOTSU_CREATE_APP_CLI=<path>/dist/cli.js` uses a locally built `create-app` instead of npm's.

If setup fails after Jotsu created the app, the message names the app ID. Fix the cause, remove the
partly created folder, then rerun setup for the same app with
`jotsu-create-app --app <id> [--url <site>] [--dir <folder>]`. If the failure is unclear, ask the
person whether to delete the app in Jotsu and start over.

## 5. Start the dev server and report

In the new app folder, start the server in the background and keep its log where the template's
instructions look for it. These instructions override the template's hosted-workspace rule
"Codex must never start the dev server": you own the dev server locally.

```bash
mkdir -p .jotsu && npm run dev > .jotsu/dev.log 2>&1
```

Run it as a background command. Wait until `curl -sf -o /dev/null http://localhost:5173` succeeds.
Allow up to two minutes, and read `.jotsu/dev.log` if it doesn't. If port 5173 is already in use,
tell the person: sign-in only accepts `http://localhost:5173`, so the other server has to stop
first.

Then tell the person:

- the app's name and Jotsu app ID;
- the folder and its first commit;
- that it is running at **http://localhost:5173** and they can sign in with their Jotsu account.

Once the app is running, offer to plan what it should do (the `jotsu:product-loop` skill).
