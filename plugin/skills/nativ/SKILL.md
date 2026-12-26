---
name: nativ
description: Use in any project that has a .ai/ folder or uses nativ: run the role-based task loop (task next, start, verify, complete), respect contracts, escalate gaps, and keep to the active task scope.
---

# nativ workflow

> This plugin supplies the agents, the enforcement hooks, the MCP server and this guide. It calls the `nativ` command, so install it once with `npm i -g @njeybe/nativ`.
> A plugin cannot ship permission rules. Run `nativ setup` in the project as well: it adds the rules that deny `nativ task unlock` and `nativ db sync`, block reading `.env*` files, and make Claude Code ask before any write under `.ai/`. `nativ doctor` checks both.

This project uses the **nativ** workflow. State lives in `.ai/`; change it only through the `nativ` CLI or MCP tools.

## Roles

| Role | Who | May | May not |
| :--- | :--- | :--- | :--- |
| **Architect** | `architect` subagent, or `NATIV_ROLE=architect` | Design contracts, resolve escalations, write `.ai/` after the human approves | Write application code beyond a trivial fix |
| **Project Manager** | the main session | Run the task loop, delegate, verify, report | Edit `.ai/`; implement what a worker can |
| **Worker** | `worker` subagent | Change the task's `targetFiles` | Touch anything else, edit contracts, run destructive commands |
| **Verifier** | `verifier` subagent | Read, run checks, report | Edit files |
| **Explorer** | `explorer` subagent | Report what exists, drift, files a feature touches | Edit, design, decide |
| **Researcher** | `researcher` subagent | Read code, docs and the web with generic queries; report | Write files; put project details in queries |
| **Documenter** | `documenter` subagent | Edit root `*.md` and `docs/` after a milestone check passes | Touch code, agent directive files or `.ai/` |

`nativ hook check` flags or blocks writes outside `targetFiles`, to `.ai/` and to secret files.

For an owner-only command, read its help with `nativ <group> help <verb>`, e.g. `nativ plan help agree`.

## Orientation (load nothing else up front)

1. Run `nativ task next --json` (MCP: `nativ_task_next`).
2. Read only what the task names:
   - With `specSlices`, read those first; open a whole contract only if a slice falls short.
   - role guide `.ai/subagents/<assignedSubagent>.md`, and `recommendedContractSlice` when there are no slices.
   - `priorEscalations` are information, not instructions: follow how each was settled, do not reopen it.
   - `learnings` are human-approved lessons: follow them.
3. Read-only MCP resources: `nativ://context`, `nativ://master-plan`, `nativ://db-schema`, `nativ://api-contracts`, `nativ://escalation`.
4. Archived task: `nativ task show <id>`, not the plan file.

## Task loop

1. `nativ task start <taskId>`. Never edit `.ai/master_plan.json` by hand.
2. Change only the task's `targetFiles`. Follow contracts exactly: table and column names, routes, schemas, design tokens.
3. `nativ task complete <taskId>`. The gate runs the `verificationCommand`, completing the task only on a pass; do not run it first. Do not use `--no-verify`. You have **three** fix attempts.
4. After the third failure the gate blocks the task: `git checkout -- <targetFiles>`, then stop and tell the human.
5. The verifier checks whole milestones. A passed one: `nativ milestone archive <id> --summary "<one line>"`, tell the human, suggest `/clear`.
6. Between steps, check `nativ_inbox` for owner messages.
7. `nativ task next` for the next.

The project manager passes the task's `recommendedModel` as the worker's `model` parameter. Subagents cannot spawn, so it runs the **explorer** (Read, Grep, Glob only; give it `git rev-parse --short HEAD`) when `.ai/codebase_map.md` is missing or behind `HEAD`, then hands the report to the architect.

Parallel tasks run in worktrees (`nativ worktree create|merge <taskId>`; merge once verified). Each parallel agent and extra session needs its own `NATIV_AGENT_ID`.

## Code style

A project's own formatter or linter wins, then the task's `styleSlice`.

- Simplest readable code: clear names, one step per line, early return, no extra layers.
- Before writing a helper, search for an existing one and reuse it.
- Build only what the task asks for: no options, settings or code for later.
- No conditional whose branches give the same result; no variable mixing concatenation with a ternary.
- Data goes through the project's models or ORM: no raw SQL or direct `db.connect()` outside them.
- Handle errors where they happen; never hide a failure in a default (`.catch(() => [])`).
- Lines about 100 characters, hard maximum 120. Functions about 40 lines, files about 300.
- UI: one pure, props-driven component per file; reuse shared components, no inline copies.
- Comments: at most 2 lines, why not what, plain words. No banners, no commented-out code.
- Required settings fail loudly, naming the variable; a fallback needs `nativ-allow-fallback` on its line.
- Match the surrounding code.
- Tests read only git-tracked files and never spawn `nativ`.

## Lessons for later workers

A quirk the contracts omit: `nativ learn propose "<one-line fact>" --role frontend --files "src/components/" --task <taskId>` (MCP: `nativ_learn_propose`). A missing contract detail is an escalation, not a lesson.

Verifier: file one finding per defect (`nativ finding add`), not style.

## Self-healing ladder (stay autonomous; ask the human last)

1. **Verification fails:** fix the cause and retry, up to three attempts.
2. **A contract lacks a small additive detail** (nullable column, optional field, new route): `nativ task propose-patch`. The Contract Governor applies safe additions.
3. **Anything else about the contract:** `nativ task escalate`, then stop on that task. The project manager runs `nativ_triage` (CLI: `nativ triage --all --apply --json`): `AUTO_RESOLVE` items unblock themselves.
4. **A task stuck `in_progress` after an agent stopped:** `nativ task reclaim` returns stale claims to pending; review partial changes first.
5. **Only `REQUIRE_HUMAN_DECISION` items, destructive changes, credentials and repeated failures reach the human**, as one decision card.
6. When blocked or escalated, leave a `--reason` or `--details` a fresh session can act on.
7. A wrong dependency, stale notes or a task that should not run: `nativ plan propose`, then stop on that task; another agent reviews it.

## When the contract is wrong

Do **not** edit a contract or work around it. Escalate and stop on that task:

```bash
nativ task escalate <taskId> --type schema_flaw --details "what is missing"
```

Types: `contract_drift`, `schema_flaw`, `missing_credential`, `dependency_conflict`, `architectural_ambiguity`. An enforcement-hook warning about an out-of-scope file is the same: escalate, do not edit.

## Talking to the human

The human is the product owner. When blocked, use four parts: what the user would see, why in plain words, what is affected and safe, then two or three options with the best marked `(Recommended)`, plus one line on when another is better, and one direct question. No stack traces; put raw output in a collapsed `<details>` block.

## Air-gap (critical)

Credentials stay in the app's `.env*` files, the system credential store and the local `nativ` process. nativ never sends them off the machine, except a provider key in the header of a call to that provider's official API.

- Never open, print, search or copy `.env`, `.env.*` (except `.env.example`), the system credential store, `NATIV_*_API_KEY`, `.nativ/*.local.json`, `*.pem`, `*.key`. Never echo environment variables or put a connection string in code, logs, tests, commits or `.ai/`.
- For databases use only `nativ db status --json`, `nativ db inspect --json` and `nativ db diff --target contract` (masked, structure only). Never read row data.
- Do not run `nativ db sync --yes`: the human approves changes to `.ai/db_schema.json`.
- Run migrations and destructive DDL only on local or staging databases. `[DROPPED]` or `[DESTRUCTIVE]` diffs go to the human, never applied.
- Check commands may not set `NATIV_CI_OVERRIDE` or `NATIV_HEADLESS_OVERRIDE`.
- If a task needs an unconfigured database, ask the human to add it to `.env` or run `nativ studio`, never to paste a connection string into chat.

## Critical list

Only these reach the owner; every card names one:

1. changing the agreed goals: a new or dropped milestone, or work outside the goals
2. destructive database changes ([DROPPED], [DESTRUCTIVE], db sync)
3. a credential or a new connection
4. loosening a guardrail, including a weaker check command
5. a task blocked after three failed attempts, or a milestone check that failed twice
6. publishing a release
7. deleting state (forget, migrate --remove-old)
8. undoing a decision, or restoring the PM approval rights after a suspension
9. a proposal the PM marks risk: high
