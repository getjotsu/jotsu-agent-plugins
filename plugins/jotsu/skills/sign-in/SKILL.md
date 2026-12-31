---
name: sign-in
description: Sign a person in to Jotsu, or connect the Jotsu plugin to their account, through their own browser. Use when the person says "sign me in to Jotsu", "log in to Jotsu", "connect my Jotsu account" or "switch Jotsu organization", asks whether they are signed in, or when a Jotsu key is missing or refused. Works for Google, GitHub and password accounts; never ask for a password.
---

# Sign in to Jotsu

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

Sign-in happens in the person's own default browser, on Jotsu's page, where they choose Google,
GitHub or a password. The only way to start it is `jotsu-login`:

- Never use a website password or credential form, the built-in browser or browser automation for it.
- Never ask for their email or password, or for their API key in the conversation. Never print, read
  or commit the key.

The Jotsu site is `https://jotsu.com` unless the person names another; pass that one as `--url`.

## 1. Check for a saved key

Keys are saved per organization: each sign-in saves its key under the organization's slug, keeping
other organizations' keys. A command uses `--org <slug>`'s key, else `JOTSU_ORG`'s, else that of
the organization whose folder it runs in, else the only one saved. If the person has keys for
several organizations and the request doesn't say which, ask which one they mean.

Run `jotsu-login --check [--org <slug>] [--url <site>]`.

- **It finds a valid key:** say which organization is connected and go to step 3, unless the person
  wants another organization. For that one, check with its `--org <slug>` first if you know the slug:
  its key may be saved already.
- **It says no valid key is saved** (for that organization): go to step 2. If the person only asked
  whether they are signed in, tell them and offer to sign them in.

## 2. Sign in through the browser

1. Run `jotsu-login [--org <slug>] [--url <site>]` yourself, as a background command. It opens
   Jotsu in their browser and prints the address in case it doesn't. Jotsu then sends a new key
   straight back to the command, which saves it; the key is never printed, so its output is safe
   to read.
2. Read the address it printed and always give the person all of it, in a code block, in case no
   browser opened or the wrong page did. They open it in a browser on this computer. Don't open it
   yourself.
3. Tell the person to approve in the browser within 5 minutes: sign in if asked, with Google, GitHub
   or their password, choose the organization (the one that owns the app, if that matters) and select
   **Approve**.
4. When the command finishes, read its output: `Saved the key for …` means it worked. Otherwise
   say what it reports (cancelled, refused, rate-limited, or no approval within 5 minutes) and offer
   to try again; when rate-limited, wait a minute first. Then run `jotsu-login --check`, with the
   `--org <slug>` it saved and the same `--url`, to confirm.

If the browser sign-in can't work (the printed address doesn't open either, the machine is reached
over SSH, no approval arrived in time, or a Jotsu site without it), fall back to pasting a key, which
the person creates at `<site>/settings/api-keys`. Never pass the key to a command, or type into a
terminal for them:

- **If you have a tool that starts a command in the person's own terminal** (in the Claude desktop
  app, its Terminal panel), start `<the command --check printed> --paste` there yourself, from their
  home folder. Then tell them it's waiting for their key in that terminal (link the tab if you
  can) and that it stays hidden as they paste.
- **Otherwise**, show them that command with `--paste` (it has the full
  path to `jotsu-login`) and ask them to run it there.

Ask them to tell you when it's done. Don't read that terminal's output: a key pasted at the
wrong prompt would be in it. Check with `jotsu-login --check` again instead.

## 3. Connect the Jotsu tools and stop

If another skill sent you here, go back to its steps now.

Otherwise, tell the person which organization is connected. If the `jotsu` tools are missing, were
refused, or should use another organization, get them connected as the `jotsu:manage-app` skill
(`../../skills/manage-app/SKILL.md`) describes: `/mcp`, then Reconnect. In Codex, the person starts a
new session instead.

Then stop. Don't create an app or go on to other work unless the person asked for it.
