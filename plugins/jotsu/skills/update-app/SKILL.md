---
name: update-app
description: Update an existing Jotsu app to the latest version of the template it was made from, keeping the person's own changes. Use when the person asks to pull in, merge or get new changes from the base template or the Jotsu template, to update or upgrade their app's template, or asks whether their app is behind it.
---

# Update a Jotsu app from its template

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

The app's repository started as a copy of a Jotsu template. This merges what has changed in that
template since into the app, on a branch, and leaves the person's own changes in place. An app made
from an example such as `customer-crm` gets base-template changes through that example's own latest
version.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

Read `../../reference/local-mode.md` first, and name and file this session as
`../../reference/sessions.md` describes. Never print the API key, `.env` or `.dev.vars`.

## 1. Prepare the update

In the app folder, on the branch the person works on (usually `main`), run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/cli/jotsu-template-update" [--org <slug>]
```

It downloads the latest template, gives it the app's name and bindings, and records it as a commit
to merge. It changes no branch or file. Exit 1 means the app isn't ready, and the message says
what to do:

- **Uncommitted changes:** ask the person whether to commit them. Don't stash or discard them
  yourself. If a goal's task is half built, finish it first.
- **No accepted API key:** sign the person in with the `jotsu:sign-in` skill.

If the app already has the latest template, say so and stop.

**Check the `From:` line.** When it says "the app's first commit", the comparison is only right if
that commit is the untouched template. Look at `git log --oneline --reverse | head`: if a later
commit already brought in a newer template by hand, and holds no app changes of its own, run the
command again with `--base <that commit>`.

## 2. Tell the person what is new

Read the `git diff` the command prints: start with `--stat`, then the parts that matter. Tell the
person in plain words:

- what they and their users will notice, grouped into a few changes, not a list of files;
- anything that changes who can sign in or what they may do, removes something, or adds a setting
  they must provide;
- which of their customizations it touches, from the conflicts and the files both sides changed.

If they only asked what is new, stop here. If they asked for the update, go on without asking
again, unless a change removes or alters something they rely on. If they want only part of it, say
that a template's changes often depend on each other, then leave out what they declined in step 3.

## 3. Merge on a branch

```bash
git switch -c template-update
git merge --no-ff --no-commit <update commit>
```

If the branch exists from an earlier attempt, ask before replacing it.

Resolve each conflict by reading all three versions: `git show :1:<file>` (the old template),
`:2:<file>` (the app) and `:3:<file>` (the new template).

- **Keep both intentions:** the person's behavior, on the template's new structure. Never resolve
  by taking one whole side unless the other side's change is already in it.
- **The template now has what the app added itself:** use the template's version and move the
  app's code to it.
- **Security, sign-in and authorization:** keep the template's new checks and the app's own extra
  ones. If they contradict each other, ask the person.
- **The template deleted a file the app changed, or the two want different product behavior:** ask
  the person.
- **`package-lock.json`:** take the template's (`git checkout --theirs package-lock.json`), then
  `npm install` adds the app's own packages. In `package.json`, keep the app's added packages and
  the template's versions of shared ones.

Then read every file the command listed as changed by both. A merge without conflicts can still be
wrong: the same property added twice, or a call to something the template renamed. Leave out a
declined change with `git checkout HEAD -- <file>` (`git rm -f <file>` for one it
added), and name it in the commit message: later updates won't offer it again.

### Migrations

Jotsu records each migration by file name and checksum, and refuses a deploy when one that already
ran has changed.

- **The template changed or removed an existing migration:** restore the app's version
  (`git checkout HEAD -- migrations/<file>`). If the app needs the difference, write it as a new
  migration.
- **The template renamed an existing one:** keep the app's file and drop the renamed copy, which
  would run the same SQL again.
- **A new template migration numbered at or below the app's highest:** `git mv` it to the next free
  number, so it runs after the app's own on every database, and update anything that names it.
  Rename only migrations this update adds.
- **A new one that creates or alters a table the app already has:** ask the person how to combine
  them.

## 4. Make the app work on the new template

1. Stop the app's dev server if it runs from this folder. Copy `.wrangler/state` to
   `.jotsu/state-before-update` if it exists, so the local data can be put back.
2. Run `npm install`, then `npm run db:migrate:local`.
3. Read the app's `AGENTS.md` again: it may have new rules.
4. Run `npm run typecheck`, `npm run test:unit` and `npm run build`, and fix what fails. A new
   template often adds rules the app's own code doesn't follow yet, such as where icons or dialogs
   come from: change the app's code to follow them. Never turn off a rule, or delete or weaken a
   test, to make it pass.
5. Regenerate generated files with the template's own scripts instead of editing them.
6. Commit the merge:

   ```bash
   git add -A && git commit -m "Update to the latest <template> template"
   ```

   Then start the dev server and run `npm test`, which needs it. Open the pages the update touched
   and the person's main ones, sign in, and check they still work. Commit any fixes.

If a check failed before the update too (test it on the original branch if unsure), say so instead
of fixing it as part of the update.

## 5. Hand it over

Tell the person what is new, how you resolved each conflict, what you left out, what you checked
and what you couldn't. Ask them to try the app at `http://localhost:5173`. Their original branch
and their live app are unchanged so far.

- **They accept it:** switch to the original branch and run `git merge template-update`, then
  delete the branch and `.jotsu/state-before-update`. Never squash or rebase the update, also in a
  pull request: the next one starts from its merge commit.
- **They don't want it:** switch back, delete the branch with their agreement, stop the dev server,
  put `.wrangler/state` back from the copy, and run `npm install`.

Deploy only if they ask, with the `jotsu:deploy` skill. The deploy applies the new migrations to
the live database.
