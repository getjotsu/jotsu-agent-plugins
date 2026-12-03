---
name: manage-app
description: Look after a person's Jotsu apps from Claude Code. Use to list their apps, read, add, change or remove an app's environment variables, check an app's deployment, or delete an app.
---

# Manage Jotsu apps

The plugin's `jotsu` MCP server is Jotsu's control-plane interface. It signs in with the person's
saved organization API key, for the site `JOTSU_URL` names (`https://jotsu.com` unless set). With
keys for several organizations it uses `JOTSU_ORG`'s, else that of the organization whose folder
Claude Code was started in, else none: then the person restarts Claude Code with `JOTSU_ORG=<slug>`
or from that organization's folder. Never
ask for the key in the conversation, and never print it or a secret value. Never run the plugin's
headers helper yourself.

If the `jotsu` tools are missing, fail to connect, or a tool says the key is missing or refused, run
`jotsu-login --check [--org <slug>] [--url <site>]` and follow the `jotsu:create-app` skill's sign-in step, which starts `jotsu-login` in the
person's terminal for them when you can. Once
the key is saved, ask the person to run `/mcp`, pick `plugin:jotsu:jotsu` and choose Reconnect; the tools
appear after that. Jotsu signs in with the saved key, not OAuth: don't use a `jotsu` authenticate
tool. Local Jotsu is reached by starting Claude Code with `JOTSU_URL=http://localhost:5959`.

## Find the app

Use `list_apps`. Inside an app folder, its ID is `APP_ID` in `wrangler.jsonc`'s `vars`. Confirm the
app's name with the person before you change anything.

## Environment variables

- `list_environment_variables` returns the names, which ones are secrets (their values are never
  returned), the set's `version`, and `redeploysProduction`.
- `set_environment_variable` and `delete_environment_variable` take that `version` as
  `expectedVersion`; each change returns the new `version`, so use the one the last list or
  change returned. If Jotsu says the version changed, list again and show the person what changed
  before retrying.
- An app built on this machine is not redeployed by a change (`redeploysProduction` is false): its
  deployed version picks the change up at its next deploy (`jotsu:deploy`). Say so when it is deployed.
- When `redeploysProduction` is true, the change redeploys the live app. Ask the person first, and
  pass `impactAcknowledged: true` only after they agree.
- Mark keys, tokens and passwords as secrets (`isSecret: true`). Take a secret value from the
  person's own words or a file they named; never echo it back.
- Locally the app reads `.dev.vars`; a changed value reaches the local app when the person copies
  it there or sets the app up again. Don't read or edit `.env` or `.dev.vars` yourself.

## Deployment

`get_deployment` reports `production` (whether the app is deployed, and its URL) and `deploy`, the
hosted workspace's latest deploy progress. To deploy, use the `jotsu:deploy` skill.

## Delete an app

Deleting removes the app from Jotsu with its deployment and resources, and can't be undone. The
local repository stays. Name the app and its ID, ask the person to confirm, and only after a clear
yes call `delete_app` with `confirm: true`. Report what Jotsu returned.
