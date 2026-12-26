# Working on a Jotsu app locally

Jotsu app templates were first written for a hosted builder (Codex in a managed workspace) that Jotsu
no longer runs. Templates published since 2026-12-25 carry local rules. An app made earlier may still
have the hosted ones, even in an `AGENTS.md` your tool loaded by itself: these rules replace them.

## Read the app's own instructions

Your tool may have loaded `AGENTS.md` already, but not the rest, so read them before changing the app:

- `AGENTS.md`: the app's repository rules. Follow them, except for the hosted-workspace rules below.
- `DESIGN.md` when present, and `artifacts/` and `docs/`: product, design and implementation rules.
- `.agents/skills/**/SKILL.md`: the template's skills (design, React Router, Jotsu resources, AI
  contracts). Read the one that fits the work.

## Hosted rules that change locally

| `AGENTS.md` says | Locally |
| --- | --- |
| "Codex must never start the dev server. The dev server is already running" | You own the dev server. Check `lsof -nP -iTCP:5173 -sTCP:LISTEN`: if the listening process runs from this app folder (its `cwd` in `lsof -a -p <pid> -d cwd`), reuse it (and, with the desktop app's preview tool, open `http://localhost:5173` by its `url` so it shows in the Browser pane); if something else is, stop and tell the person (sign-in only accepts port 5173). Otherwise, if you have the desktop app's preview tool (`preview_start`) and the app folder has `.claude/launch.json`, start its entry by name, so the app runs in the Browser pane; else start it as a background command, `mkdir -p .jotsu && npm run dev > .jotsu/dev.log 2>&1`. Either way wait with `curl --retry-connrefused --retry 60 --retry-delay 2 -sf -o /dev/null http://localhost:5173`. |
| `.jotsu/dev.log` is the workspace's dev-server log | Still the log to read; the server you started writes it. Read it first when a page, action, MCP call or startup fails. |
| `npm test` needs the dev server already running | Make sure the server responds before `npm test`. |
| `npm run test:cold-start` must not run while the managed server runs | Don't run it: it checks a hosted preview and needs `JOTSU_DEV_HOST`. |
| `docs/playbooks/testing.md`: the managed development server is already running; if it is unavailable, report the MCP check as blocked | Start the server as above, then run the MCP check. |
| MCP is the default for external tools or outside data, or direct third-party fetches are barred (in `AGENTS.md` or the app's docs) | The app reaches an outside system through an MCP server connected in Jotsu, or by calling the provider's API with a key the person saves as the app's secret. The person's choice, or the approved plan, decides; without one, use a connected MCP server that covers the need, otherwise the provider's documented API. Call the provider only from server code, and never put the key in source, logs or browser code. Connected MCP servers are still reached only through the Jotsu proxy, and AI model calls still go through Jotsu inference. |
| Instructions addressed to "Codex" | They apply to you. |
| "Initial build instructions": read `docs/reference/build-contract.md` | No template ships it; the goal and task brief replace it. |

Everything else in `AGENTS.md` still applies: icon imports, observability, filesystem routes,
migrations, MCP access through `scripts/tools/` and the Jotsu resource skill, and the validation
steps (`npm run typecheck`, `npm test`).

## Facts about the local app

- It runs at `http://localhost:5173`, the only address its sign-in accepts.
- `.dev.vars` (git-ignored) holds `APP_ID`, `JWT_SECRET` and `JOTSU_API_KEY` for
  the dev server;
  `.env` (git-ignored) holds `JOTSU_API_KEY` and `JWT_SECRET` for the deploy scripts;
  `wrangler.jsonc` holds `JOTSU_URL` and the development D1, KV and R2 bindings. Never read, print
  or commit `.dev.vars` or `.env`. A new secret goes in with `jotsu-secret <NAME>`, which takes
  its values from the person in the browser and writes `.dev.vars` and Jotsu itself.
- `.jotsu/` is kept out of Git (`.git/info/exclude`).
- Local D1 migrations: `npm run db:migrate:local`.
- Loop state lives in `artifacts/plan/` as typed JSON. `jotsu-plan-validate` checks it.
