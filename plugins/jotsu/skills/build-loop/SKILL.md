---
name: build-loop
description: Build one task of a Jotsu app's current goal with a builder subagent and commit it. Use from the goal loop for each task, or when the person asks to build, retry or fix a specific task.
---

# Build loop: one task

**Check where you are running first.** This plugin works only in Claude Code or Codex running on the
person's own computer. In Claude's chat (web, desktop or mobile), in Cowork, or in a cloud session
(`CLAUDE_CODE_REMOTE` is `true`), do none of the steps here and don't try another way. Say that the
Jotsu plugin can't work there because it creates and runs the app on their computer, and to ask
again in the Claude desktop app's **Code** tab with a folder on their computer, or by running
`claude` in a terminal. Setup steps: `https://jotsu.com/docs/quickstarts/first-application`. A local
session they follow from another device (Remote Control) is fine.

In Codex, read `../../reference/codex.md` before anything else here. Paths starting with `../../` are
relative to this skill's folder, not the app's.

Read `../../reference/local-mode.md` first. Name and file this session as
`../../reference/sessions.md` describes.

The plugin's `jotsu-*` commands aren't on the PATH. Wherever one is named here or in the plugin's
reference files, run it as `node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"` with its arguments.

1. **Start.** In the goal file, set the task's `status` to `active` and `currentTaskId` to its id.
   Its dependencies must be `complete`. Run `jotsu-plan-validate`. Make sure the dev server
   responds.
2. **Build.** Run the `jotsu:builder` agent with a brief that contains only:
   - the app folder and the goal file path;
   - the task id, its `brief` and `checks`;
   - the goal's acceptance scenarios that this task touches;
   - review gaps to fix, when this is a repair.
3. **Check what came back.** The builder reports what changed, the checks it ran and their results,
   and the commit. Confirm with `git log -1 --stat` and `git status` that the commit exists, contains
   the task's change and the goal file with the task `complete` and `currentTaskId` `null`, and that
   the working tree is clean. Run `jotsu-plan-validate`.
4. **When it fails.** If the builder reports a blocker it cannot fix (a missing capability, a
   product question), keep or discard its uncommitted edits with the person (stash them with a
   message naming the task if they want to keep them), so the tree is clean. Set the task to
   `blocked` with a `blocker` and `currentTaskId` to `null`, validate, commit the plan change, and
   bring the question to the person. If repeated attempts show the approach is wrong, return to
   the goal loop and re-plan the task instead of retrying.

Intermediate tasks rely on their checks; the goal loop's browser review covers the goal once all its
tasks are complete.
