# Naming and filing a Jotsu app's sessions

In the Claude desktop app, keep a person's Jotsu work easy to find in the sidebar: each session is
named after its app and filed in the app's own section. Do this once per
session, in the main conversation only (not in a builder or reviewer subagent), and only with the
desktop app's tools: renaming the session and the sidebar's sections. Without them, skip it.

## The session's name

- The session that sets up the app is named after the app's title, as Jotsu shows it:
  `Customer App`.
- Any other session for the app is `<app title> / <what it is for>`, the second part short and in
  the person's words: `Customer App / Plan the roadmap`, `Customer App / Goal 2`,
  `Customer App / Deploy`.
- Rename it only if it still has the name the app gave it, or a name you set; never replace a name
  the person chose.

The app's title is the one given to `jotsu-create-app --title`, or the app's name in Jotsu (from
the request or the `jotsu` MCP tools' `list_apps`). Use the app folder's name if neither says.

## The app's section

Each app has its own section, named `<organization name> / <app title>`: `Acme Inc / Customer App`.
The organization's name is the one `jotsu-login --check` reports when run in the app folder:
`Acme Inc` in `for the organization Acme Inc (acme)`, or the slug when it gives only that.

The person may have renamed the section, so look for where the app's sessions already are before
going by name:

1. List the person's sessions, archived ones included and with a high limit (such as 200), and
   find those whose folder is this app's folder or inside it. If any is filed in a section, use
   that section, whatever it is called; if they are in several, use the most recent session's.
   Skip a section named after the organization alone, or one that also holds another app's
   sessions: it isn't this app's own (earlier versions of the plugin filed all of an
   organization's apps together).
2. Otherwise list the sidebar's sections and use the one with the app's section name, or create it.
3. File this session in it (`self`).

Never rename a section or move other sessions unless the person asks.
