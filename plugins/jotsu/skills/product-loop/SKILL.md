---
name: product-loop
description: Plan what a Jotsu app should become, as a roadmap of goals the person approves. Use after creating a Jotsu app, when the person describes what their app should do, or asks to plan, change or reorder the app's roadmap.
---

# Product loop: plan the app's roadmap

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

You hold this loop in the main conversation. The person owns the product decisions; you propose
and they approve.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

Read `../../reference/local-mode.md` first. Name and file this session as
`../../reference/sessions.md` describes. Work in the app's folder.

## 1. Understand the app

- Read the app's `AGENTS.md`, `artifacts/` and `docs/` to know what the template already does.
- When the plan depends on what Jotsu supports (outside systems, email, AI, scheduled jobs, domains),
  check the page that covers it, found as `../../reference/docs.md` explains, before you
  propose a goal around it.
- Ask what the app is for, who uses it and what they need to get done. Ask only the questions whose
  answers change the plan; make routine choices yourself and say what you chose.
- An app reaches an outside system (a CRM, payments, email) through an MCP server the person
  connects in Jotsu, or by calling the provider's API from its server code with a key the person
  saves as the app's secret. The person's choice decides. Without one, use a connected MCP server
  that covers the need, otherwise the provider's documented API. AI model calls still go through
  Jotsu inference.
  - Direct API integrations work locally once the key is set, so plan them where they belong in the
    roadmap; don't defer them for lack of an MCP server. Tell the person which provider and secret
    name (such as `RESEND_API_KEY`) the goal needs; the key is set with `jotsu-secret` (the
    `jotsu:manage-app` skill's Secrets section), never in the conversation.
  - A locally built app can't reach MCP servers yet (its local signing secret isn't the one Jotsu
    holds), so put capabilities that use one after the goals that work without them.
  - If neither path can cover the need, say so rather than building a stand-in.

## 2. Propose the roadmap

Write `artifacts/plan/roadmap.json` (schema: `../../schemas/roadmap.schema.json`):

- `vision`: one or two sentences on what the app is for and who uses it.
- `goals`: ordered outcomes, each something the person can *do* when it is done, stated in their
  words (`outcome`), with a short `title`. Ids are `G1`, `G2`, … in build order.
  - G1 delivers the primary workflow end to end: navigation, the main records saved and listed,
    real data. Later goals widen it.
  - Keep each goal small enough to build and review in one sitting. Leave later possibilities out
    of the roadmap rather than inflating a goal.
- `status`: `proposed`; every goal `proposed`; `currentGoalId`: `null`.

Run `jotsu-plan-validate` and fix every problem it reports. Show the person the vision and goals as
a short list and ask them to approve or change it.

## 3. Approval

When the person approves, set `status` to `approved` and validate again. Commit
`artifacts/plan/roadmap.json` with the message `Plan the roadmap`.

Then offer to start the first goal (the `jotsu:goal-loop` skill).

## Changing the roadmap later

The person can reorder, add, remove or reword goals that are not yet accepted. Edit the roadmap,
keep accepted goals as they are, validate and commit (`Revise the roadmap`). A change to the current
goal's outcome returns to the goal loop to revise its tasks.
