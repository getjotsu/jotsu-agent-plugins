# Naming and filing a Jotsu app's sessions

In the Claude desktop app, keep a person's Jotsu work easy to find in the sidebar: each session is
named after its app and filed under a section for the app's organization. Do this once per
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

## The organization's section

The section is named after the organization the app belongs to, as `jotsu-login --check` reports
it, run in the app folder: the name in `for the organization Acme Inc (acme)`, or the slug when it
gives only that. The app's folder sits in a folder named after that slug.

1. List the sidebar's sections. Reuse one with that name, else create it.
2. File this session in it (`self`). Leave other sessions where they are unless the person asks.
