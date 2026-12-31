---
name: import-app
description: Import an existing Jotsu app from its GitHub (or other Git) repository and run it locally. Use when the person asks to import, clone, check out or pull down a Jotsu app that a teammate or they already built, to work on an app from their GitHub organization, or to set up an app on a new computer.
---

# Import an existing Jotsu app

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

This clones the app's repository, connects the clone to the app in the person's Jotsu organization,
and runs it at `http://localhost:5173`. The app keeps its code, history, Jotsu app and live version.
For a new app, use the `jotsu:create-app` skill instead.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

The person needs two separate kinds of access: to the repository (their GitHub account), and to the
app in Jotsu (membership of the organization that owns it). Never ask them to paste an API key or a
GitHub token into the conversation, and never print, read or commit `.env` or `.dev.vars`.

## 1. Find the repository

Use the repository the person named: `owner/name`, or its https or ssh address. If they only named
the app or their GitHub organization, list what they can open with
`gh repo list <organization> --limit 100` and ask which one if it isn't clear. Without `gh`, ask for
the address.

Importing runs the repository's own code on this machine, with the person's Jotsu key. Go on when
it is theirs or their organization's. If it belongs to someone else, say this and ask first.

## 2. Get ready

- **The saved key:** follow the `jotsu:sign-in` skill (`../../skills/sign-in/SKILL.md`). The key must be
  for the Jotsu organization that owns the app, which can differ from the GitHub organization's name.
- **Node and port 5173:** follow steps 2 and 4 of the `jotsu:create-app` skill
  (`../../skills/create-app/SKILL.md`).

## 3. Import it

From the folder that holds the person's Jotsu apps, such as `~/Projects` (not inside another Git
repository), run this as a background command, since it installs and builds the app:

```bash
node "${CLAUDE_PLUGIN_ROOT}/cli/jotsu-import-app" <owner/name or address> [--branch <name>] [--org <slug>] [--url <site>] [--dir <folder>]
```

It clones with the access this machine already has (`gh` when signed in, else git's own). It checks
that the app is in the key's organization, writes `.env` and `.dev.vars` (git-ignored) with the
person's own key, installs the locked dependencies, creates the local database, type-checks and builds.
Without `--dir`, the app goes in `<organization>/<repository>`, as `jotsu-create-app` does.

On success it prints the app's title, ID, `Folder:` and branch. If it stops, the message says why:

- **Couldn't clone:** the person's GitHub account can't open the repository, or the name is wrong.
  They sign in with `gh auth login` in their own terminal, or ask the repository's owner for access.
  A GitHub organization with single sign-on may also have to authorize their login.
- **The organization has no such app:** they may belong to the right one but have another's key
  saved. Ask which organization owns the app, sign them in to it (`jotsu:sign-in`), and pass `--org <slug>`. If they
  aren't a member, one of its admins has to invite them. Don't change the app's `APP_ID` to get past this.
- **The app belongs to another Jotsu site:** confirm the site with the person before passing
  `--url`; their key is sent there.
- **`.env` or `.dev.vars` is committed:** tell the person. Removing it changes a shared repository,
  so ask before you do it, and never show what the file holds.
- **An npm step failed:** the app is already cloned and connected, so don't import it again. Fix the
  cause in the folder it names, then run the remaining commands it prints. A type or build error may
  be in the committed code: say so before changing it.
- **The folder isn't empty:** use another `--dir`. Never delete the person's folder; it may hold work
  that isn't pushed.

## 4. Set what a local run lacks

The command lists the names of variables the app has in Jotsu but not here. The local database also
starts empty, without the live app's or a teammate's data.

- **Secrets:** ask which the person wants to set now, and use the `jotsu:manage-app` skill's
  "Secrets" steps. Before each form opens, tell them to choose **Don't set it in production**:
  the live app already has its value, and any other choice replaces it for everyone.
- **Plain variables:** name them. Don't copy the live values yourself; they may point at live systems.

## 5. Start it and report

Follow steps 6 and 7 of the `jotsu:create-app` skill to start the dev server and move this session
into the app's folder, with one difference: this repository is shared. If it has no
`.claude/launch.json`, don't add one unless the person agrees. Don't push anything they didn't ask
to push.

Then tell the person the app's name, folder and branch, that it is running at
**http://localhost:5173**, what is still unset, and any committed file the command says setup changed.

`artifacts/plan/`, if the repository has it, holds the roadmap and goals the app was built from. Check it
with `jotsu-plan-validate` and offer to continue with the `jotsu:goal-loop` skill; without it, offer
the `jotsu:product-loop` skill. A deploy publishes the app for everyone who uses it, so before the first
one from here make sure the branch is up to date with the remote.
