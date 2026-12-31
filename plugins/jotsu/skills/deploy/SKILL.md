---
name: deploy
description: Deploy a Jotsu app from its local repository to Jotsu. Use when the person asks to deploy, publish, ship or update the live version of a Jotsu app built on this machine.
---

# Deploy a Jotsu app

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

A deploy publishes the app's current build as its live production version on Jotsu. Ask the
person before each deploy unless they just asked for it. Never print the API key or `.env`.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

Name and file this session as `../../reference/sessions.md` describes.

## 1. Check the app is ready

In the app folder:

- The working tree is committed (`git status --short` is empty). Otherwise ask whether to commit
  first; a deploy should match a commit.
- `npm run typecheck` and `npm test` pass. Fix failures before deploying.
- The app's site is `JOTSU_URL` in `wrangler.jsonc`'s `vars`. Always pass it to the deploy as
  `--url <site>`; without it the deploy uses the session's `JOTSU_URL`.
- `npm test` needs the app's dev server running; see `../../reference/local-mode.md`.

## 2. Deploy

Run the template's own deploy, as a background command when it may take more than two minutes:

```bash
npm run deploy -- --url <site>
```

It builds the app, asks Jotsu for a deploy token with the app's saved key, and uploads the build.
`npm run deploy -- --dry-run` assembles the upload without publishing. On success it prints JSON
with the app's `appUrl`. If it fails, read its output: a refused key means the key in the app's
`.env` is no longer valid, so the person saves a new one with `jotsu-login` and replaces
`JOTSU_API_KEY` in `.env` themselves; a payment or entitlement message means the person has to act
in Jotsu's billing; anything else is the app's to fix. Jotsu's guide to failed deployments is the
docs page on deploying, found as `../../reference/docs.md` explains.

## 3. Check and report

Call `get_deployment` for the app (`APP_ID` in `wrangler.jsonc`) and read `production`. Open its
`url` (for example with `curl -sI`), and tell the person the URL, the deployed commit (the local
`HEAD` you deployed) and what you checked. If the app is not reachable yet, say so with what
`get_deployment` reports.

After a deploy, a Pro organization's app can be given a custom domain: see the `jotsu:manage-app`
skill's "Custom domains".
