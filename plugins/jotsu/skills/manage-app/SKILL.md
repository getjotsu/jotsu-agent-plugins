---
name: manage-app
description: Look after a person's Jotsu apps. Use to list their apps, read, add, change or remove an app's environment variables, set a secret by opening a local form ("set DUFFEL_API_KEY", "add my Stripe key", any name like *_API_KEY, *_TOKEN, *_SECRET or *_PASSWORD), check an app's deployment, give a deployed app a custom domain (my own domain, point my domain at the app, a CNAME, use example.com for my app), or delete an app.
---

# Manage Jotsu apps

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

The plugin's `jotsu` MCP server is Jotsu's control-plane interface. It signs in with the person's
saved organization API key, for the site `JOTSU_URL` names (`https://jotsu.com` unless set). With
keys for several organizations it uses `JOTSU_ORG`'s, else that of the organization whose folder
Claude Code was started in, else none: then the person restarts Claude Code with `JOTSU_ORG=<slug>`
or from that organization's folder. Never
ask for the key in the conversation, and never print it or a secret value. Never run the plugin's
headers helper yourself.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

If the `jotsu` tools are missing, fail to connect, or a tool says the key is missing or refused,
follow the `jotsu:sign-in` skill (`../../skills/sign-in/SKILL.md`), which checks the saved key and signs
the person in through their own browser. Once the key is saved, ask the person to run `/mcp`, pick `plugin:jotsu:jotsu` and choose Reconnect; the tools
appear after that. Jotsu signs in with the saved key, not OAuth: don't use a `jotsu` authenticate
tool. Local Jotsu is reached by starting Claude Code with `JOTSU_URL=http://localhost:5959`.

For a question about Jotsu these steps don't answer (pricing, balance, what the platform supports),
find and read the page that covers it, as `../../reference/docs.md` explains.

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
- Use these tools for plain (not secret) variables only. Locally the app reads `.dev.vars`; a
  changed plain value reaches the local app when the person copies it there or sets the app up
  again. Don't read or edit `.env` or `.dev.vars` yourself.

## Secrets

Keys, tokens, passwords and anything else secret are set with `jotsu-secret`, never with
`set_environment_variable`, so the value never passes through the conversation. You never see or
enter the value: running the command only opens a form for the person. Use it even where a tool's
description suggests the Dashboard or `npx @jotsu/cli env set`.

A name like `DUFFEL_API_KEY`, `STRIPE_SECRET_KEY`, `*_TOKEN` or `*_PASSWORD` is a secret; don't ask
whether it is. When the person asks to set one, open the form in this turn. Don't first ask where
the key should live, and don't hold back because no code reads it yet or the roadmap plans another
design (such as an MCP server): set it, then mention that in a sentence.

1. Use the name the person gave. If they only named the service ("my Duffel key"), use the name the
   app's code expects, else the usual one (`DUFFEL_API_KEY`), and say which. The app is the one whose
   folder you are in; ask only when you aren't in an app's folder.
2. Before running it, tell the person, in these words or close to them: "A page will open in your
   browser where you enter the development value and the production value. What you type there goes
   straight to `.dev.vars` on this computer and to Jotsu. It is never sent to the AI, so please don't
   paste it here."
3. In the app's folder, run `jotsu-secret <NAME>` (add `--url <site>` with `JOTSU_URL` from
   `wrangler.jsonc` when it isn't `https://jotsu.com`, and `--org <slug>` when asked). Run it in the
   background and wait for it: it ends when the person saves or cancels the form, or after 10 minutes.
   In the page the person can give a different production value, reuse the development value, or not
   set it in production.
4. Report what it printed: which of `.dev.vars` and Jotsu it set, and when production picks the
   value up. If the dev server is running, restart it so it loads the value.

If `jotsu-secret` isn't found, the plugin was updated while this session was open: ask the person to
restart Claude Code (or start a new session) and ask again.

If the browser can't open (SSH, no desktop), give the person this command for their own terminal,
where they type the values hidden: `node`, the quoted absolute path of `jotsu-secret` in the
plugin's `cli/`, then `<NAME> --paste`, run from the app's folder.

Exit code 1 means nothing was saved: relay the message (a reserved name, a variable already stored
as plain, a cancelled form, or Jotsu's refusal). Never pass a value on the command line, never read
`.dev.vars` to check it, and never ask for a secret in the conversation. If the person pastes one
here anyway, don't use it: tell them it is now in this conversation, suggest they replace the key at
its provider, and set the new one with `jotsu-secret`.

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
On Cloudflare DNS, tell the person to set the CNAME's proxy status to DNS only (gray cloud) before
saving it, since Cloudflare proxies new records by default: a proxied record can fail with Error 1014
(CNAME Cross-User Banned). If they see that error with DNS only set, the domain usually isn't active
in Jotsu yet: check its status as below. The steps are at
`<site>/docs/deploy/custom-domain#if-you-see-error-1014`.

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
