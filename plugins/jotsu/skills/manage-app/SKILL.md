---
name: manage-app
description: Look after a person's Jotsu apps from Claude Code. Use to list their apps, read, add, change or remove an app's environment variables, check an app's deployment, give a deployed app a custom domain (my own domain, point my domain at the app, a CNAME, use example.com for my app), or delete an app.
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
`jotsu-login --check [--org <slug>] [--url <site>]` and follow the `jotsu:create-app` skill's sign-in step, which signs the person in through
their browser. Once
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

## Custom domains

A Pro organization can serve a deployed app at a domain it owns. Jotsu's tools: `list_domains`,
`add_domain`, `verify_domain`, `set_primary_domain` and `remove_domain`, each with the `appId`
(and the `hostname`, except to list). If they are missing, this Jotsu doesn't offer custom domains
yet. When a tool refuses (a bad or Jotsu-owned hostname, Pro required, the app's domain limit, a
domain another app has, an unknown domain, a domain not active yet, DNS or status briefly
unavailable, custom domains not set up on this Jotsu), relay its message as is; for the brief
outages, suggest trying again shortly.

**Free organizations.** Custom domains need Pro: if `add_domain` says so, tell the person to upgrade
in Jotsu's dashboard, under Settings, then Billing. An organization that leaves Pro keeps its
domains, but page visits to them redirect (302) to the app's `jotsu.app` address and other
requests get 404. Listing, verifying and removing still work; adding needs Pro again.

**Add.** Call `add_domain`. Show the person both records to create at their DNS provider, each
value in its own code block so it can be copied:

- the TXT record (its name, `_jotsu-verification.<hostname>`, and value), which proves they own the
  domain;
- the CNAME (its name, the hostname, and target, `customers.jotsu.app`), which sends visitors to
  Jotsu.

A root domain such as `example.com` can't usually have a CNAME: it needs CNAME flattening at the
DNS provider (Cloudflare supports it). Otherwise suggest a subdomain such as `www.example.com`.
On Cloudflare DNS the CNAME may be proxied or DNS only; if proxied, set the zone's SSL/TLS mode to
Full (strict).

**Verify.** When the person says the records exist, call `verify_domain` once. If the domain is
still `awaiting_ownership`, relay `errors[0]` and suggest waiting a few minutes before asking you
to try again: DNS changes take time to show. Never retry in a loop.

**Follow its status.** Call `list_domains` and say what the domain's `status` means:

| Status | Meaning |
| --- | --- |
| `awaiting_ownership` | The TXT record hasn't been found; create it, then verify. |
| `waiting_for_dns` | Ownership is proven; create the CNAME, or wait for it to show. |
| `verifying`, `issuing_certificate` | Jotsu and Cloudflare are setting it up; wait a few minutes. |
| `active` | The app is live at the domain. |
| `needs_attention` | Something is wrong; relay its `errors`. |
| `unknown` | Jotsu couldn't read the status; try again shortly. |

To move a site that is already live elsewhere without downtime, mention the optional certificate
TXT records `list_domains` gives after the ownership record: created first, they let the
certificate issue before the CNAME is switched to Jotsu.

**Primary.** Offer `set_primary_domain` (`primary: true`) only for an `active` domain, and say that
page visits to the app's `jotsu.app` address will then redirect (301) there while the organization
is on Pro. `primary: false` stops that.

**Remove.** Removing takes the domain off the app. Name it and ask the person first; only after a
clear yes call `remove_domain`. Then remind them to delete its TXT and CNAME records at their DNS
provider, which Jotsu can't do.

The person can do the same in a terminal with the Jotsu CLI: `jotsu domains list`,
`add <hostname>`, `verify <hostname>` and `remove <hostname>` (which asks first, or takes
`--yes`). Jotsu's guide is at `<site>/docs/deploy/custom-domain`.

## Delete an app

Deleting removes the app from Jotsu with its deployment and resources, and can't be undone. The
local repository stays. Name the app and its ID, ask the person to confirm, and only after a clear
yes call `delete_app` with `confirm: true`. Report what Jotsu returned.
