---
name: goal-loop
description: Build the next goal of a Jotsu app's approved roadmap, task by task, then review it in a browser and ask the person to accept it. Use when the person asks to start, continue, resume or finish a goal of their Jotsu app.
---

# Goal loop: deliver one goal

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

You hold this loop in the main conversation. Builders and the reviewer are subagents with fresh
context; give them what they need, not this conversation.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

Read `../../reference/local-mode.md` first. Name and file this session as
`../../reference/sessions.md` describes. Work in the app's folder, on a clean Git
working tree (commit or set aside unrelated changes with the person first).

## 1. Select the goal

- Run `jotsu-plan-validate`. The roadmap must be `approved`; if it is not, use `jotsu:product-loop`.
- If `currentGoalId` names a goal, continue it. Otherwise offer to resume a `paused` or `blocked`
  goal whose cause is gone, or take the first `proposed` goal. Ask the person to confirm unless they
  already asked for that goal, then set the goal's status to `active` in the roadmap (and its goal
  file, when it has one) and set `currentGoalId`. A new goal's file is written in step 2; validate
  once it exists.

## 2. Plan the goal

Write `artifacts/plan/goals/<nn>-<slug>.json` (schema:
`../../schemas/goal.schema.json`), for example `01-write-and-find-notes.json`:

- `title`, `outcome` and `status` match the roadmap.
- `contract`: the product behavior this goal makes true, in a few sentences. When it adds lasting
  product rules, write them in the app's `artifacts/contract/` as well. The template accepts only
  `contract`, `instructions`, `reference`, `playbooks` and `plan` under `artifacts/`; any other folder
  breaks every page.
- `acceptanceScenarios` (`G1-A1`, …): what the person does and observes when the goal works,
  including saving, reloading, empty and error states that matter, and the app's MCP interface when
  the goal changes data. Freeze them now: building must not weaken them.
- `tasks` (`G1-T1`, …): the smallest increments that build the goal. One task is fine. Split only
  where parts are independent or need separate integration. No tasks for paperwork or review. Each
  `brief` states the observable change and why (`problem`, `intendedChange`), and the observations
  that prove it (`observableProof`); add `limits` only when they matter. `checks` names the commands
  that must pass (at least `npm run typecheck` and `npm test`). `dependencies` names earlier tasks
  it needs.

Inspect the current source before deciding the approach; a small experiment is fine. When a task
depends on how Jotsu behaves, find and read the page that covers it, as
`../../reference/docs.md` explains, and put what the builder needs from it in the task's
`brief`, with the page's URL. Validate,
show the person the scenarios and tasks briefly, and commit the plan (`Plan G1: <title>`).

## 3. Build each task

For each task whose dependencies are complete, in order, follow `jotsu:build-loop`. Build one task
at a time.

## 4. Review the goal

After the last task, make sure the dev server responds (see local mode), then run the
`jotsu:reviewer` agent with:

- the app folder and `http://localhost:5173`;
- the goal file path, its acceptance scenarios and the person-facing outcome;
- the commits made for this goal (`git log --oneline <plan commit>..HEAD`).

The reviewer returns `passed`, specific gaps, or `blocked`.

- **Defects in agreed behavior:** add a repair task to the goal file (the next free `G1-T<m>`, with
  the gaps in its brief and `dependencies` on the tasks it fixes), commit the plan change, build it
  with `jotsu:build-loop`, then review again. Reopen an existing task instead only when no complete
  task depends on it.
- **New scope:** the person's decision. Ask, and either add a task the same way or leave it for a
  later goal.
- **Blocked:** clear the cause the reviewer names (start the server, or ask the person for the setup
  step), then review again. Never change the app to get around a setup problem.
  If the cause is in the app's template (the reviewer says a template update fixes it), the app
  can't clear it itself: go on to step 5, tell the person which check stayed unverified and why, and
  offer to update the app from its template (the `jotsu:update-app` skill).

## 5. Ask for acceptance

When review passes, set the goal's status to `complete` in both files, validate, commit
(`Complete G1: <title>`), and tell the person what they can now do, what was checked, and how to
try it at `http://localhost:5173`. Ask them to accept the goal.

- On acceptance, set the status to `accepted` in both files and `currentGoalId` to `null`, validate
  and commit (`Accept G1`). Offer the next goal.
- If they report a problem, set the goal back to `active` in both files first, then handle it as a
  review gap (step 4) and ask again after it is fixed.

Pause or block a goal when the person asks or a concrete dependency stops it (`paused` or
`blocked` in both files); resume it by setting `active` again. Pause between tasks: finish or
block the active task first. A paused or blocked goal can stay set aside while the person starts
another goal; only one goal is `active` at a time.

A goal is accepted only with all its tasks complete. If the person accepts the outcome without a
remaining task, move that work to a later goal's outcome and remove the task first.
