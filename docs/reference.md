# nativ reference

Every command, setting and guardrail in nativ, in one place. New to nativ? Start with the [README](../README.md): it explains what nativ does and how to get going in a few minutes.

## Contents

| Commands | Settings and safety |
| :--- | :--- |
| [Roles](#roles) · [Workflow](#workflow) | |
| [Command map](#command-map) | [Design profiles](#design-profiles) |
| [Where project state lives](#where-project-state-lives) | [Configuration](#configuration) |
| [Setup and health](#setup-and-health) | [Guardrails](#guardrails) |
| [Tasks](#tasks) | [Files nativ manages](#files-nativ-manages) |
| [Verification](#verification) · [Code style](#code-style) | [MCP server](#mcp-server) |
| [Learnings](#learnings) | [Providers](#providers) |
| [Owner delegation](#owner-delegation) | [Concurrency and telemetry](#concurrency-and-telemetry) |
| [Agent review and the digest](#agent-review-and-the-digest) · [Plain explanations](#plain-explanations) | [Concurrency and telemetry](#concurrency-and-telemetry) |
| [Escalations and triage](#escalations-and-triage) | [Upgrading from 2.x](#upgrading-from-2x) |
| [Database](#database) · [Contract drift](#contract-drift) · [PR evidence](#pr-evidence) | [Troubleshooting](#troubleshooting) |
| [Worktrees](#worktrees) · [Queue](#queue) | [For maintainers](#for-maintainers) |
| [Studio, tests and benchmarks](#studio-tests-and-benchmarks) | |

---

## Roles

Seven roles. Each one has a single job and hands a concrete result to the next.

| Role | Job | Runs on | Never |
| :--- | :--- | :--- | :--- |
| **Explorer** | Maps components, routes, models, conventions and drift from the contracts. Has only Read, Grep and Glob | The provider and model in `roles.explorer` | Edits, designs or decides |
| **Architect** | Designs the database, API and UI contracts; resolves escalations | The provider and model in `roles.architect` | Writes application code |
| **Project Manager** | Runs the task loop, delegates, reports back to you | Your main Claude Code session | Edits contracts or does tasks itself |
| **Workers** | Build one task each: backend, frontend, database, QA, Flutter, DevOps, security, migration | The provider and model in `roles.worker` | Touch files outside the task, or contracts |
| **Verifier** | Reruns the checks and reviews the diff against the contracts | The provider and model in `roles.verifier` | Edits anything |
| **Researcher** | Answers one outside question (library docs, versions, the web) and reports its sources and confidence | The provider and model in `roles.researcher` | Edits anything, or puts project names, paths or code in a search |
| **Documenter** | Updates README, CHANGELOG and `docs/` after a milestone check passes, describing only what shipped | The provider and model in `roles.documenter` | Edits anything outside doc paths |

- **One rulebook.** Every agent follows `AGENTS.md`; `CLAUDE.md` and `GEMINI.md` point at it.
- **The researcher answers, it does not edit.** It is a Claude Code agent, not a task role. It returns its report to the architect, and its web searches pass the [web guard](#web-guard).
- **The documenter is a task role.** Its target files must be doc paths: `README*`, `CHANGELOG*` and `CONTRIBUTING*` at the root, other root `*.md` files, and anything under `docs/`. It never touches `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` (at any depth), `.ai/`, `.claude/` or `templates/claude-agents/`.
- **The project manager starts everyone else.** Subagents cannot start other subagents, so it
  runs the explorer, the workers and the verifier.
- **Swap any model or vendor.** The roles are fixed; what runs behind them is configurable.

[Back to contents](#contents)

---

## Workflow

| Step | You ask Claude to... | What happens |
| :--- | :--- | :--- |
| 1. Explore | run the **explorer** (existing code only) | A map of components, routes, models and conventions, plus drift from the contracts. The architect saves it as `.ai/codebase_map.md`. |
| 2. Design | use the **architect** | Experience-First or Data-First track, design brief, style tiles, wireframes, component map. A redesign starts with a clickable mockup of the main screen for your approval, then the UI spec. It stops for your approval after each contract. |
| 3. Plan | let the architect add tasks | Each task has `targetFiles`, `acceptanceCriteria`, `specRefs` and a `complexity` level. |
| 4. Build | run `nativ task next` and delegate to a **worker** | The worker gets only what it needs: contract slices, settled escalations and approved lessons. |
| 5. Check | let the worker complete the task | The gatekeeper runs your verify phases, then the task's command, then a code-style check. |
| 6. Review | ask for a **verifier** pass | An independent read of the diff against the contracts. |
| 7. Improve | approve lessons agents proposed | `nativ learn list --status proposed`, then `approve` or `reject`. |
| 8. Compact | archive the finished milestone, then `/clear` | `nativ milestone archive` shrinks the plan to a one-line summary. The plan holds the state, so a fresh session loses nothing and costs fewer tokens. |

[Back to contents](#contents)

---

## Command reference

Run `nativ` by itself for a read-only summary of the active milestone, progress, blockers and next
actions. Outside a project it shows how to get started. Both exit 0. In a managed project a missing
or unreadable plan produces an error and exits 1.

`nativ --help` groups the ten everyday commands into getting started, development and management.
`nativ --help-advanced` lists the other commands. `nativ --help-all` includes all paths and aliases.
Older command names still work and print one line on stderr. See [Deprecated command names](#deprecated-command-names).

An optional `[targetDir]` defaults to the current directory. Most commands accept `--json` for scripting.
Run `nativ <command> --help` for the full option list. `--help` works for every command, including the ones an agent may not run. In Claude Code an agent cannot run `--help` after an owner-only command, because the deny rules match it. It reads that help with `nativ <group> help <verb>`, for example `nativ plan help agree`.

**What runs automatically.** `nativ init` detects the project, runs setup and scans supported codebases
for style. The queue dispatches tasks, checks work and handles milestone review and archiving.
Use these commands when you want an additional step.

- `nativ checks suggest` lists checks that match your project.
- `nativ triage --all` reports on pending escalations. Add `--apply` to apply eligible fixes.
- `nativ lessons mine` drafts lessons and routes findings from recent work for review.
- `nativ evidence <id>` collects recorded results for a pull request.

### Command map

**Who** says who should run it: **You** in a terminal, an **Agent** (directly or through MCP), or a Claude Code **Hook**. Commands marked *You only* refuse to run without an interactive terminal, and the permission rules `nativ setup` writes also deny them to agents.

| Command | What it does | Who |
| :--- | :--- | :--- |
| [`init`](#nativ-init) | Create the project's state (outside the repository by default); `--design` picks a design profile, `--lite` a state-only plan | You |
| [`config`](#nativ-config) | Inspect settings and find the commands that change them | You, Agent |
| [`design check`](#nativ-design-check) | Scan UI files for design-rule violations | You, Agent |
| [`setup`](#nativ-setup) | Print the plugin step; `--project-files` writes the Claude Code project files | You |
| [`unsetup`](#nativ-unsetup) | Remove the project files nativ wrote, after a typed `yes` | *You only* |
| [`profile`](#nativ-profile) | Show the ceremony profile, or switch it (`prototype`, `solo`, `enterprise`) | Show: You, Agent. Switch: You, in a terminal |
| [`parts`](#nativ-parts) | List, turn on or turn off the optional parts | You, Agent |
| [`where`](#where-project-state-lives) | Show where the project's state lives, its size and mode | You, Agent |
| [`migrate`](#where-project-state-lives) | Move state outside the project: `--auto`, `--dry-run`, `--copy`, `--verify`, `--remove-old` | You, Agent (`--auto`); `--remove-old`: *You only* |
| [`forget`](#where-project-state-lives) | Remove the state kept outside the project | *You only* |
| [`doctor`](#nativ-doctor) | Check the integration and the harness; `--fix` repairs | You, Agent (read-only) |
| [`models`](#nativ-models) | Provider access, each provider's models and each role's model; `--refresh` asks again; `--disconnect` removes a saved key | You, Agent (read-only); `--disconnect`: *You only* |
| [`models set`](#nativ-models-set) | Set one role's provider, model or effort, or apply the suggested pick | *You only* |
| [`settings set`](#nativ-settings-set) | Change a validated project setting: role models, `checks.project`, `routing.*`, `testIntegrity` | *You only* |
| [`delegate grant` / `revoke`](#owner-delegation) | Let the PM decide held items for a set time, up to 14 days; ends it early | *You only* |
| [`delegate status`](#owner-delegation) | Show whether a delegation is active and until when | You, Agent |
| [`update`](#nativ-update) | Refresh directives, role guides and agents to the latest templates | You |
| [`validate`](#nativ-validate) | Check the contracts and role guides are well formed | You, Agent |
| [`status`](#nativ-status) | Progress and telemetry | You, Agent |
| [`hook status`](#nativ-hook) | Enforcement mode, role and active task scope | You, Agent |
| [`task next`](#nativ-task-next) | The next executable task with its context | Agent |
| [`task list`](#nativ-task-list) | List tasks with filters | You, Agent |
| [`task show`](#nativ-task-show) | One task from the plan or its archive | You, Agent |
| [`task add`](#nativ-task-add) | Add a task | Architect |
| [`task quick`](#nativ-task-quick) | Add and start a one-off task in one step | You, Agent |
| [`task start`](#nativ-task-start) | Mark a task in progress | Agent |
| [`task reclaim`](#nativ-task-reclaim) | Free tasks left in progress by a stopped agent | You, Agent |
| [`task complete`](#nativ-task-complete) | Complete a task through the gatekeeper | Agent |
| [`task block`](#nativ-task-block) | Block a task with a reason | Agent |
| [`task escalate`](#nativ-task-escalate) | Escalate a contract gap to the architect | Agent |
| [`task propose-patch`](#nativ-task-propose-patch) | Propose a governed contract change | Agent |
| [`task unlock`](#nativ-task-unlock) | Lift a task's file scope in an emergency | *You only* |
| [`milestone archive` / `restore`](#nativ-milestone-archive--restore) | Move a finished milestone out of the plan, or bring it back | You, Agent (`restore` by CLI) |
| [`milestone activate`](#nativ-milestone-activate) | Make an open milestone the one new tasks join | You, Architect |
| [`verify`](#nativ-verify) | Run verification for a task, a milestone or all | You, Agent |
| [`check instructions`](#nativ-check-instructions) | Other tools' rule files that contradict or copy `AGENTS.md` | You, Agent |
| [`checks suggest` / `try`](#nativ-checks) | List the checks that match the project's check packs; run one and record a proof | You, Agent |
| [`style scan` / `show` / `decide`](#nativ-style) | Learn the project's code style, show it, settle rule conflicts | You, Agent (`decide`: *You only*) |
| [`learn propose`](#nativ-learn-propose) | Propose a lesson for later workers | Agent |
| [`learn list`](#nativ-learn-list) | List lessons | You, Agent |
| [`learn approve` / `reject`](#nativ-learn-approve--reject) | Decide on a lesson | *You only* |
| [`learn retire`](#nativ-learn-retire) | Stop attaching an approved lesson to tasks; it stays listed as retired | *You only* |
| [`plan propose`](#nativ-plan) | Ask for a change to a task: dependencies, notes, release or drop | Agent |
| [`plan list`](#nativ-plan) | List plan changes by status or task | You, Agent |
| [`plan approve` / `reject`](#nativ-plan) | Decide on a plan change | *You only* |
| [`plan features`](#nativ-plan) | Write the feature map that journey checks name | *You only* |
| [`plan modules`](#nativ-plan-modules) | Write the module map that the `modules` and `exports` rules read | *You only* |
| [`plan suggest-modules`](#nativ-plan-suggest-modules) | Print a first module map from the code as JSON; writes nothing | You, Agent |
| [`review`](#agent-review-and-the-digest) | Let another agent decide the waiting proposals | You, Agent |
| [`explain`](#nativ-explain) | Show the plain explanation of a request, writing one when none is saved | You, Agent |
| [`digest list` / `undo`](#agent-review-and-the-digest) | See every applied decision; undo one within 30 days | You (`undo`: *You only*) |
| [`escalation resolve`](#nativ-escalation-resolve) | Settle an escalation with a note, recorded in the digest with undo | Architect |
| [`triage`](#nativ-triage) | Evaluate pending escalations; decision cards for you | You |
| [`finding list` / `answer`](#nativ-finding) | List verifier findings as open, accepted or declined; settle one with a reason kind | You (`answer`: PM or owner), Agent (`list`) |
| [`notify test`](#nativ-notify-test) | Check the webhook or command that tells you a decision is waiting | You |
| [`db status` / `inspect` / `diff`](#nativ-db-status--inspect--diff) | Masked, structure-only database checks | You, Agent |
| [`db sync`](#nativ-db-sync) | Copy a live schema into `.ai/db_schema.json` | *You only* |
| [`contract diff`](#nativ-contract-diff) | Routes and UI components that drifted from the API and UI contracts | You, Agent |
| [`evidence`](#nativ-evidence) | The evidence for a pull request: criteria, gate runs, scope, drift, verdict and cost | You, Agent |
| [`risk`](#nativ-risk) | The changed files ranked by risk, with the reasons, so review starts with the riskiest | You, Agent |
| [`verdict`](#nativ-verdict) | Record the verifier's pass or fail on a task | Agent |
| [`worktree create` / `list` / `merge` / `remove`](#nativ-worktree) | Isolated worktrees for parallel tasks | You, Agent |
| [`run` / `run status` / `run pause` / `run stop`](#nativ-run) | Start and control the queue | You, Agent |
| [`stop`](#nativ-queue) | Ask chat-run agents to stop writing | You, Agent |
| [`scorecard`](#nativ-scorecard) | First try, scope, cost and quality per role and model | You, Agent |
| [`eval rate` / `eval judge`](#nativ-eval) | Rate finished tasks yourself, and run the LLM judge on a sample | `rate`: You only; `judge`: You, Agent |
| [`studio`](#nativ-studio) / `db ui` | Studio at <http://127.0.0.1:4790>, on this computer only; `db ui` opens the previous page at <http://localhost:4983> | You |
| [`runs list` / `show`](#nativ-runs) | List recorded agent runs and replay one turn by turn | You, Agent |
| [`test gen`](#nativ-test-gen) | Generate contract and database tests | You, Agent |
| [`bench`](#nativ-bench) | Synthetic benchmarks | You, Agent |
| [`mcp`](#nativ-mcp) | Run the MCP server over stdio | Claude Code |
| [`dev link` / `unlink` / `status`](#nativ-dev) | Contributors, in a nativ clone: run this clone as the `nativ` command and plugin | `link` / `unlink`: PM only; `status`: You, Agent |
| `hook check`, `context`, `event` / `inbox` | Hook entry points: PreToolUse, SessionStart, activity and owner inbox | Hook |

### Deprecated command names

Eight older names still work. Each prints one line on stderr that names its replacement, keeps the
same output and exit codes, and will be removed in the next major release, not before. `nativ stop`,
and the MCP tools `nativ_queue_status` and `nativ_queue_stop`, are not deprecated.

| Old name | Use instead | Note |
| :--- | :--- | :--- |
| `tasks` | `task list` | Same as `task list` |
| `task verify` | `verify` | Same arguments as `verify` |
| `runs replay` | `runs show` | Same arguments as `runs show` |
| `worktree cleanup` | `worktree remove` | `remove` discards the branch |
| `queue start` | `run` | Same `--concurrency`, `--engine` and `--detach`. A folder named like a subcommand is passed with a leading `./` |
| `queue status` | `run status` | Same arguments |
| `queue pause` | `run pause` | Same arguments |
| `queue stop` | `run stop` | Same arguments |

[Back to contents](#contents)

---

### Where project state lives

A project's state (`.ai/` and `.nativ/`) lives outside the repository by default. It can also stay in the repository in the older legacy layout.

- **Outside the repository (default).** `nativ init` gives a new project an id and keeps its state in `projects/<id>/` under the nativ home, its local settings under that folder, and its worktrees under `worktrees/<id>/`. The project's files get no `.ai/` folder.
- **In the repository (legacy, still supported).** A project that already has its state folders in the tree keeps using them, and nothing changes on upgrade. `nativ init --legacy-state` creates the in-tree layout for a new project.
- **Not set up yet.** A folder with neither `.ai/` nor a registered id keeps nothing in the project. Its notes live in the nativ home under `projects/_<slug>-<hash>`, and `nativ where` reports `Mode: not set up` until you run `nativ init`. `init` moves those notes into the project's state folder by name, never overwriting; a name already there is kept and reported. A stray `.nativ/` left by an older version is moved out by `nativ init` and `nativ setup` the same way.

In a git submodule, or a repo made with `git init --separate-git-dir`, the project folder is the top of the working folder.

Moving an existing in-tree project out is a choice you make, never automatic. The session start and `nativ doctor` show one line when in-tree state exists, and `nativ migrate --auto` does the move up to the last step:

```bash
nativ migrate --auto                     # dry-run, copy and verify; deletes nothing
nativ migrate [targetDir] --remove-old   # human only: close agent sessions first
```

`migrate --auto` stops at the first blocker, refuses while a task is in progress, and prints the `--remove-old` command for you to run. Until `--remove-old` runs, the in-tree folders still win, so an interrupted migration is safe to retry.

The nativ home is `NATIV_HOME` when set (it must be an absolute path). Otherwise it is:

- Windows: `%LOCALAPPDATA%\nativ`
- macOS: `~/Library/Application Support/nativ`
- Linux: `$XDG_DATA_HOME/nativ`, or `$HOME/.local/share/nativ` when `XDG_DATA_HOME` is not set

Each project gets an id shaped `<slug>-<8 hex>`, stored in the repository's own git config as `nativ.projectId`. The registry in the nativ home records it. When nativ finds a project it decides whether the folder is new, the same project, moved, or a copy. It refuses to register a copy as a second project.

```bash
nativ where [targetDir] [--json]         # where the state lives, its size and mode (or not set up)
nativ migrate [targetDir] --dry-run      # list files, sizes, target and anything blocking
nativ migrate [targetDir] --copy         # copy with a SHA-256 manifest; deletes nothing
nativ migrate [targetDir] --verify       # re-hash both sides and mark the copy verified
nativ migrate [targetDir] --remove-old   # human only, interactive
nativ forget [targetDir]                 # human only, interactive
```

`migrate` refuses to run while a task, a worktree, the queue or the Studio is running. In a folder nativ does not manage it refuses and changes nothing, because there is no in-repository state to move. A folder with only a stray `.nativ/` is not migrated; `nativ init` or `nativ setup` moves that out.

`--remove-old` re-verifies the copy, lists what it will move, and asks you to type exactly `yes`. Append-only logs are checked by prefix: the copy must be the start of the live file, and any bytes the live log gained after the copy are appended before the move.

The move is all or nothing. Every platform first moves the old in-repository state folders into `<home>/trash/<id>/<timestamp>/`. After a successful move, nativ copies any log bytes written since the verify, then writes the provider files to `.git/info/exclude`. Only after that does it hand each trashed folder to the system trash, on a best-effort basis. If a move fails, nativ rolls the moves back and reports that. An interrupted run is finished by the next `--remove-old`, which says so in plain words. Nothing is deleted outright.

`--remove-old` no longer edits `.gitignore`. Provider files are hidden through `.git/info/exclude`, so they stay out of git on your machine only. The managed `nativ` block in `.gitignore` is left in place for the team; once everyone has migrated, remove it in a normal commit.

Before any move, nativ renames each folder to a sibling and back. A folder that is locked, for example by an open editor or agent session, stops the run before anything moves.

`forget` asks you to type the project id, then removes the project's state folder, its worktrees folder, its registry entry and `nativ.projectId`. Your working tree is not touched. In a folder nativ does not manage it refuses, because there is nothing to forget, and it removes nothing.

Guards for state outside the repository:

- Writes to the external state folder are blocked like writes to the in-tree one. Contract and plan files ask for the architect; other roles are denied or asked. Settings are denied for every role.
- Credential files in that folder are denied for every role.
- The hook checks read, search and find tools (Claude Code, and the read tools of Gemini CLI and Antigravity), so agents cannot read state secrets through them. This is a hook check, not a sandbox.
- Plans, check commands and agent shells cannot set `NATIV_HOME`.
- In a folder nativ does not manage, a PM-only command typed by an agent is refused with a message to run `nativ init` first. No grant is minted, and the hooks write no events or claims there.

Projects set up before this change get the new hook matcher from `nativ update`. `nativ doctor` reports the old one, and `nativ doctor --fix` repairs it.

[Back to contents](#contents)

---

### Setup and health

#### `nativ init`

Create the project's state, scan the stack into the context file, write the workflow files (`AGENTS.md`, directives), then run `setup`. The state goes outside the repository unless the project already has in-tree state or you pass `--legacy-state`. Setup writes no Claude project files by default; it prints the plugin step (see [Quick start](../README.md#quick-start)).

```bash
nativ init [targetDir] [-f, --force] [--cli <name>] [--lite] [--project-files] [--legacy-state]
nativ init [targetDir] --new-id                 # a copied project gets a fresh id and empty state
nativ init [targetDir] --adopt --confirm <id>   # take over the state of a copied project
```

| Option | Description |
| :--- | :--- |
| `-f, --force` | Overwrite existing specification and directive files |
| `--legacy-state` | Keep the state inside the project in `.ai/` (the older layout) |
| `--new-id` | Give a copied project a fresh id, so it gets its own empty state |
| `--adopt` | Take over the state of a copied project. Needs `--confirm <id>`, the project's typed id, so two copies never share a plan by accident |
| `--confirm <id>` | The typed project id that confirms `--adopt` |
| `--lite` | State only: an empty plan, with no contracts or role guides. Add them later with `nativ parts on <part>` |
| `--project-files` | Also write the Claude project files (`.mcp.json`, hooks, agents, `CLAUDE.md`) the plugin would otherwise deliver |
| `--design <taste-v1|taste-v2>` | Set the design profile in `.ai/ui_specs.md` and install the taste-skill bundle |
| `--git-visibility <mode>` | `hidden` (default) adds a managed `.gitignore` block listing only nativ's generated files; `shared` ignores only secret and machine files |
| `--cli <name>` | Also install hooks for `gemini`, `codex`, `antigravity`, `cursor` or `opencode`. Repeatable. `claude` is accepted and adds nothing. See [Hooks on each CLI](#hooks-on-each-cli) |

#### `nativ design check`

Scan UI source files for design-rule violations. Exits 1 on any error.

```bash
nativ design check [paths...] [--profile <id>] [--json]
```

| Option | Description |
| :--- | :--- |
| `--profile <id>` | `taste-v1` or `taste-v2`; default is the profile in `.ai/ui_specs.md`. With neither, the command exits 1 |
| `--json` | Print findings as JSON |

#### `nativ setup`

Write `.nativ/config.json`. In a folder nativ does not manage, the settings go to the nativ home, and setup writes no `.gitignore` block and creates no `.git` folder. Before it plans its changes, setup moves a stray `.nativ/` out of the working tree, by name and without overwriting, and reports what it moved and kept. `--dry-run` moves nothing. For Claude Code it prints the plugin step and writes no project files. With `--project-files` it also writes `.mcp.json`, `.claude/settings.json` (permissions and hooks), `.claude/agents/` and `CLAUDE.md`. Project files that already exist are left as they are; `nativ doctor --fix` and `nativ update` repair or refresh them. Safe to run any number of times.

```bash
nativ setup [targetDir] [options]
```

| Option | Description |
| :--- | :--- |
| `--project-files` | Write the Claude Code project files the plugin would otherwise deliver |
| `--command <cli>` | How Claude Code should start nativ, e.g. `"npx -y @njeybe/nativ"` (default: `nativ` when installed globally). Used with `--project-files` |
| `--enforcement <mode>` | `block` (default) or `warn`; a stored `off` reads as `warn`. Lowering a project that is already `block` to `warn` is for the owner, in a terminal; a first setup and `--dry-run` are not limited |
| `--dry-run` | Show what would change without writing |
| `-f, --force` | Also replace agent and directive files you edited |
| `--json` | Output the result as JSON |

#### `nativ unsetup`

*You only, in an interactive terminal.* Removes the Claude Code project files nativ wrote, so the plugin is the only copy. It also removes the nativ hook entries written for Codex, Cursor, OpenCode, Gemini and Antigravity. It shows the plan first, then asks you to type exactly `yes`. It removes only content nativ wrote and you have not edited; your own settings, hooks and servers stay. It refuses without a terminal, and the permission rules deny it to agents.

```bash
nativ unsetup [targetDir]
```

#### `nativ config`

`nativ config [targetDir]` shows the active profile, model assignments by role, enabled and disabled
parts, the number of configured project checks and routing settings. This view is read-only.
Explore providers with [`nativ models`](#nativ-models), switch profiles with [`nativ profile`](#nativ-profile)
or toggle features with [`nativ parts`](#nativ-parts). Only the owner can use
[`nativ models set`](#nativ-models-set) and [`nativ settings set`](#nativ-settings-set) in a terminal.

#### `nativ profile`

Show or switch the active ceremony profile. A profile sets the defaults for the gatekeeper, governor and enforcement hooks. When the project has no profile set, `enterprise` is used.

- `prototype`: Maximum velocity for hackathons and spikes. Auto-adopts additive contract patches, test integrity off, and warns on style/scope violations.
- `solo`: Balanced defaults for solo developers and small teams. Enforces task file scope, test integrity blocking, and lightweight reviews.
- `enterprise`: Maximum governance for high-stakes production code. Strict blocking enforcement, test integrity blocking, and strict human review. The default when no profile is set.

Only the owner switches the profile, in an interactive terminal. Agents are refused, even with `NATIV_HEADLESS_OVERRIDE=1`. A script with no terminal is refused too, unless it sets `NATIV_HEADLESS_OVERRIDE=1`, the explicit override for that case.

```bash
nativ profile [profile] [targetDir] [options]
```

```bash
nativ profile                         # Show current profile and the values in use
nativ profile solo                    # Switch to the solo profile (owner, in a terminal)
nativ profile enterprise --json       # Switch and return config as JSON
```

Showing the profile lists each setting in use. When an override changed a value, the line says what the profile itself sets, for example `off (the profile has block)`.

| Option | Description |
| :--- | :--- |
| `--json` | Output the current or updated settings as JSON. Without a switch, the output has an `overrides` list: the settings whose value in use differs from the profile's own |

#### `nativ parts`

Choose which optional parts this project uses. The core is always on and cannot be switched off. The optional parts are `contracts`, `db`, `studio`, `queue`, `roles`, `review`, `design`, `style` and `evals`.

```bash
nativ parts [list] [--json]     # every part, on or off
nativ parts on <part>           # turn on; writes only that part's missing template files
nativ parts off <part>          # turn off; changes only the list
```

The list is the `parts` key in `.nativ/config.json`. A project with no `parts` key has every part on, so existing projects do not change.

- `on` never overwrites a file. Contracts writes `db_schema.json` and `api_contracts.json`, design writes `ui_specs.md` and the taste bundle, and roles writes the architect and documenter guides. The other parts write nothing.
- `off` changes only the list. Files already written stay where they are.
- A command or MCP tool of a part that is off prints "The <part> part is off for this project. Turn it on: nativ parts on <part>" and exits with code 1. These are gated: `db` (`db status`, `inspect`, `diff`, `sync`, `ui`), `studio`, `queue` (`run`, `run status`, `run pause`, `run stop`, `runs list` and `show`, and `stop`), `contracts` (`triage` and `test gen`), `review` (`review`, `digest list` and `seen`), `design` (`design check`) and `style` (`style scan` and `show`).
- Approvals and undo, `validate`, `propose-patch`, and escalation (`task escalate`, `escalation resolve`) stay in the core.
- The session context and the project manager playbook leave out sections for parts that are off.
- `nativ validate` and `nativ doctor` check a file only when the part that ships it is on. `contracts` gates `db_schema.json` and `api_contracts.json`, `design` gates `ui_specs.md`, and `roles` gates the role guides.
- The `roles` part ships six guides: architect, documenter, database, backend, frontend and qa-tester. When `roles` is on, `nativ validate` requires all six.
- Turning a part on later adds only that part's missing template files. A lite project moved to full keeps its plan and its own files.

#### `nativ doctor`

Check the integration for drift (MCP server, hooks, permissions, agents, providers) and the harness itself: settings that switch the guardrails off (`disableAllHooks`, `bypassPermissions`), credentials in files agents read (file and line only), generic provider keys that nativ ignores (name and where, never the value), roles with no guide, and lessons waiting for approval.

```bash
nativ doctor [targetDir] [options]
```

| Option | Description |
| :--- | :--- |
| `--fix` | Repair missing or out-of-date files (runs setup) |
| `--command <cli>` | How Claude Code should start nativ (see `setup`) |
| `--no-deep` | Skip asking Claude Code (`claude mcp list`) whether the server connects |
| `--json` | Output the report as JSON |

For Claude Code, when the project has no Claude project files, doctor checks that the plugin is enabled (`nativ@nativ` in `enabledPlugins`) and says how to install it. When project files exist, it checks and, with `--fix`, repairs them as before.

It also warns when the managed `.gitignore` block is missing (`--fix` adds it) and prints the `git rm --cached` command for nativ files already committed. It never runs that command.

For each CLI it finds, doctor checks that nativ's hook entries are present and says how to fix a gap in plain words, usually `nativ update --cli <name>`. For Codex it reminds you to trust the hooks. For Gemini it says nativ cannot confirm that Gemini runs its hooks, because Gemini documents no switch for them.

Doctor also lists the parts that are on and off (in `--json` too), and skips the code-style check when `style` is off.

Two lines are about checks. `checks:placeholder` is a warning when an open code task still has the starter check, which proves nothing about the code; it names the task and the command that sets a real one. `contracts:drift` is information: it names the backend languages whose API drift nativ cannot check in this project.

Run it after updating Claude Code or nativ.

#### `nativ models`

Shows what nativ can reach and what each role will run on: each provider's access, its models, where an API key was found, and each role's provider, model and effort, with any problem in plain words. It only reads; it never changes a setting.

```bash
nativ models [targetDir] [--refresh] [--json] [--disconnect <provider>]
```

| Option | Description |
| :--- | :--- |
| `--refresh` | Check access and ask each provider for its models again, instead of using the cache |
| `--json` | Output the report as JSON |
| `--disconnect <provider>` | Remove nativ's saved API key for `claude-api`, `openai-api` or `gemini-api`. *You only*, in an interactive terminal. Refused when the key comes from a `NATIV_*` variable; unset that variable instead |

The text output has three parts:

```text
Providers
<provider>: <access>
  key <NATIV_VARIABLE> found in nativ environment variable
  key saved in system credential store
  could not list models: <CODE> - <reason>
  <model-id>  efforts: <levels>  tier: <number or ->  (locked)

Roles
  <role>: <provider>, <model or provider default>, effort <level or default>

<a line for each role that cannot run, with a suggestion>
```

Access reads one of: `connected`, `signed out`, `sign-in expired`, `not installed`, or `could not be checked`. A check that times out or cannot reach the provider is reported as `could not be checked`, never as signed out. nativ names the `NATIV_` variable, or says the key is saved in the system credential store, and never prints the value.

#### `nativ models set`

*You only, in an interactive terminal.* Changes one role's route, model or effort. It is a shortcut for [`settings set`](#nativ-settings-set) on `roles.<role>`. Agents and runs without a terminal are refused.

```bash
nativ models set <role> [targetDir] [--provider <route>] [--model <id>] [--effort <level>]
nativ models set <role> [targetDir] --suggested
```

It prints the old and new value. `--suggested` applies the pick that `nativ models suggest` makes for the role, using the scorecard's role for a worker. When there is no pick, it says so and changes nothing. No MCP tool is added for either command.

#### `nativ settings set`

*You only, in an interactive terminal.* Writes one project setting after checking it against the settings schema. It writes through the same path Studio uses, so keys nativ does not touch are kept.

```bash
nativ settings set <key> <value> [targetDir]
```

| Key | Value |
| :--- | :--- |
| `roles.<role>.provider`, `roles.<role>.model`, `roles.<role>.effort` | As in [Configuration](#configuration) |
| `checks.project` | A JSON array of command strings, or a comma-separated list |
| `routing.allowStrongerModel`, `routing.auto` | `true` or `false` |
| `testIntegrity` | `block` or `off`. Any other value, `warn` included, is refused. A saved value wins over the profile, and a saved `warn` from an older file runs as `block` |

A key the schema does not know, or a value it rejects, is refused with the schema's own message, and nothing is written. Agents are refused. Runs without a terminal are refused too, unless `NATIV_HEADLESS_OVERRIDE=1` is set.

#### `nativ update`

Refresh directives, role guides, agents and hooks that nativ wrote and you have not edited. It refreshes only the files that already exist, so it does not add Claude project files to a plugin-only project. Edited files are kept and reported. A directive file that matches any earlier nativ template is refreshed too. Contracts and the plan (`db_schema.json`, `api_contracts.json`, `ui_specs.md`, `master_plan.json`, `context.md`) are never touched.

`update` also installs hooks for each CLI found on your PATH, or named with `--cli <name>` (repeatable). See [Hooks on each CLI](#hooks-on-each-cli).

```bash
npm install -g @njeybe/nativ@latest
nativ update [targetDir] [-f, --force] [--cli <name>]     # --force also replaces files you edited
nativ doctor
```

Read the [CHANGELOG](../CHANGELOG.md) before upgrading across a major version.

#### `nativ validate`

Check that every `.ai/` contract parses and has the expected shape, that role guides exist, and that each task's `specRefs` resolve. A plan with a feature map is also checked: an invalid map, and a journey check that names a feature the map does not have, are reported. An invalid module map is reported under *Module map:*, and the check exits with code 1. It exits with code 1 on duplicate task ids (archived milestones count) and on duplicate milestone ids, and names the id and where it appears.

```bash
nativ validate [targetDir]
```

#### `nativ status`

Progress per milestone; with `--telemetry`, durations, token and cost estimates, pass rates and role violations.

```bash
nativ status [targetDir] [-t, --telemetry] [--json] [--full]
```

`--json` returns full tasks only for the active milestone, one line for each other milestone and the telemetry summary. Add `--full` for every task and per-task telemetry. Archived milestones count toward the totals.

The text output adds a `Delegation active until <time>, granted by <name>, scope: <list>.` line while an owner delegation is active. The project manager's session context carries the same line. Neither shows anything once it expires or is revoked. See [Owner delegation](#owner-delegation).

#### `nativ hook`

```bash
nativ hook status [targetDir] [--json]    # enforcement mode, role and active task scope
nativ hook check [--cli <name>]           # PreToolUse hook (reads the tool call from stdin)
nativ hook context [--cli <name>]         # SessionStart hook (prints orientation)
nativ hook event [--cli <name>]           # activity hook (records agent activity, prints nothing)
nativ hook inbox [--cli <name>]           # prints owner messages waiting for the agent
nativ hook stop [--cli <name>]            # Stop and SubagentStop hook: sends an agent back once (Claude Code)
nativ hook selftest --cli <name> [--bin <path>] [--json]
                                          # runs each hook on a sample payload in that tool's format
```

`hook selftest` builds a throwaway project and checks three things for the tool named by `--cli` (`claude`, `gemini`, `codex`, `antigravity`, `cursor` or `opencode`): a write to a protected path is denied, a write to a task's target file is allowed, and the activity hook records an event. `--bin` picks the CLI entry to test; by default it tests the copy running the command. Exit status is 1 when a check fails.

`--cli` names the calling CLI: `claude`, `gemini`, `codex` or `antigravity`. Without it, the CLI is read from the payload. `init` and `update` wire these hooks into each CLI's settings, so you do not run them by hand. Claude Code's PostToolUse, SubagentStart and SubagentStop hooks call `event` in the background (`async`), so agents do not wait for them. PreToolUse also matches `Agent` and `Task` to record subagent spawns. Studio-dispatched runs are recorded by the Studio itself. The hooks call the `nativ` on your PATH: after upgrading, run `nativ update` (or `nativ setup`) in each project so its settings gain the new hooks.

#### Hooks on each CLI

nativ installs hooks for six agent CLIs. Claude Code gets them from the plugin, or from `.claude/settings.json` with `--project-files`. Gemini CLI, Codex CLI, Antigravity, Cursor and OpenCode get them when the CLI is found on your PATH (`cursor` for Cursor), or when you name it with `--cli` on [`init`](#nativ-init) or [`update`](#nativ-update). `--cli` is repeatable, and `--cli claude` adds nothing.

<!-- nativ-check-ignore-start -->

| CLI | Settings file | Hooks nativ registers |
| :--- | :--- | :--- |
| Claude Code | `.claude/settings.json` | Scope check before tool calls; orientation at session start; inbox on prompt submit and after each tool call; activity after each tool call and on subagent start and stop; a stop check when the main session ends a turn and when a sub-agent ends |
| Gemini CLI | `.gemini/settings.json` | Scope check before tool calls; orientation at session start; inbox before each agent turn and after each tool call; activity after each tool call and after each agent turn |
| Codex CLI | `.codex/hooks.json` | Scope check before tool calls; orientation at session start; inbox on prompt submit and after each tool call; activity after each tool call and on stop |
| Antigravity | `.agents/hooks.json` | Orientation at session start; scope check before tool calls; activity after each tool call; inbox before each model call; inbox and activity on stop |
| Cursor | `.cursor/hooks.json` | Orientation at session start; scope check before tool calls and before file reads; activity and inbox after each tool call; activity on subagent start and stop |
| OpenCode | `.opencode/plugins/nativ.js` | Scope check before tool calls (the plugin throws on a deny, which stops the call); activity after each tool call |

<!-- nativ-check-ignore-end -->

The same rules run on every CLI, in the same order: the scope check (writes outside the active task's target files, and into `.ai/`, `.nativ/` and secret files), the stop flag, the web guard, the credential guard and the helper-model guard. A worker's spawn of a helper on another model is denied in `block` mode and only logged otherwise. A payload nativ cannot read fails open: the call is allowed and the reason goes to stderr.

In Claude Code, when the project manager starts a nativ agent without a model, the hook sets the one its role is configured with (`roles.<role>.model`, as the Agent tool's `opus`, `sonnet`, `haiku` or `fable` alias), so the agent does not inherit the main session's model. A model the project manager does pass must match that role's, by id or by alias. Other CLIs are left as they are.

In a folder nativ does not manage, a PM-only command from an agent is refused with a message to run `nativ init` first, and the hooks write no events there. See [Where project state lives](#where-project-state-lives).

The permission deny list is different. nativ writes it only to Claude Code's settings. It blocks the human-only commands such as `task unlock`, `plan approve` and `db sync`, and secret-store reads. Other CLIs get the hook rules, not that list.

nativ changes only its own entries in each file, and other hooks and settings stay as they are. In hidden git mode, the Codex, Antigravity and Cursor hook files and nativ's OpenCode plugin join the managed `.gitignore` block while they hold only nativ's entries.

For Codex, setup also writes nativ's MCP server into `.codex/config.toml` as a `[mcp_servers.nativ]` table, under the same condition as `.codex/hooks.json`. Every other line in that file stays as it was. A `[mcp_servers.nativ]` table defined another way (dotted keys or an inline table) is left alone and setup prints why. `nativ unsetup` removes nativ's table and its sub-tables, and deletes the file when nothing else is in it. In hidden git mode the file joins the managed `.gitignore` block only while it holds nativ's table alone.

**Trust and enable steps**

- **Claude Code:** accept the workspace trust dialog (see [Quick start](../README.md#quick-start)).
- **Codex CLI:** run /hooks in Codex and choose Trust. Rewriting the hooks changes their hash, so trust is needed again after each change nativ makes. Codex also loads the MCP server from `.codex/config.toml` only after the project is trusted.
- **Gemini CLI:** nativ cannot confirm that Gemini runs its hooks, because Gemini documents no switch for them. `nativ doctor` says so.
- **Antigravity:** nativ writes its hooks switched on. `nativ doctor` lists no trust step for it.
- **OpenCode:** no step. OpenCode has no hook config file, so nativ writes a small plugin that passes each tool call to `nativ hook check` and `nativ hook event`. It uses OpenCode's 1.x plugin API (`tool.execute.before`), which plugins built for OpenCode 2 do not share. OpenCode reads `AGENTS.md` itself, so it needs no orientation hook; it gets no owner inbox. A plugin file nativ did not write is never overwritten.
- **Cursor:** no step. Cursor also runs the hooks in `.claude/settings.json` (its third-party imports setting, on by default). nativ recognises a Cursor payload whichever file called it and answers in Cursor's format, with exit code 2 on a deny. Activity is recorded only from Cursor's own hook file, so a project with both files logs each call once. Warp's agent reads the same hook file behind a feature flag (`warp agent run`); nativ has not tested it there.

**Stop checks (Claude Code).** When an agent is about to stop with nativ work still open, the stop hook sends it back once with what to do. A sub-agent that started a task and leaves it in progress is told to complete, block or escalate it, or to ask the project manager, unless it is waiting on its own question. The main session, as project manager, is sent back when a worker waits for its answer, and once for each milestone finished in the last day that is not yet checked and archived. An agent is never sent back twice in a row. Sessions the queue or Studio started are left to their runner, and no milestone reminder comes while the queue holds its lock.

**Owner inbox.** Messages from the owner to an agent are delivered between steps, so a running agent picks them up without a restart. Each message is delivered once.

- **Claude Code:** after each tool call and when a prompt is submitted.
- **Gemini CLI:** before each agent turn and after each tool call.
- **Codex CLI:** when a prompt is submitted and after each tool call. Codex's stop hook cannot add context, so a message waits for the next step.
- **Antigravity:** before each model call. At stop, a pending message makes the agent continue with it.

Where a hook cannot deliver, an agent can call the `nativ_inbox` MCP tool, which AGENTS.md asks it to check between steps. `nativ task start` and `nativ task complete` also print any waiting message. Waiting messages are stored under `.nativ/inbox/`, which hidden git mode ignores.

[Back to contents](#contents)

---

### Tasks

The task lifecycle lives in `.ai/master_plan.json`. Never edit it by hand; these commands lock it, so parallel agents never lose updates.

```
 pending ──start──> in_progress ──complete (gatekeeper passes)──> completed
                         │
                         ├──block──────> blocked
                         └──escalate───> blocked  ──(architect resolves)──> pending

 pending or blocked ──plan change (approved)──> dropped   (final)
```

`dropped` is final: a dropped task is never picked or started, never satisfies a dependency, settles its milestone, and is left out of progress totals. Only a person approves a drop, through [`plan approve`](#nativ-plan).

#### `nativ task next`

The next executable task in the active milestone: an in-progress task first, otherwise the first pending task whose dependencies are done.

```bash
nativ task next [targetDir] [--json]
```

With `--json`, the task carries everything a worker needs:

| Field | Contents |
| :--- | :--- |
| `roleGuide`, `recommendedContractSlice` | Which guide and which contracts the role reads |
| `recommendedModel` | The model in `roles.worker` (`roles.documenter` for documenter tasks). Omitted when that role has no model |
| `specSlices`, `specWarnings` | The referenced contract sections, size-capped, and any refs that did not resolve |
| `priorEscalations` | The task's settled escalations with their resolution notes (last 3) |
| `learnings` | Approved lessons that fit the task's role and files (at most 5) |

`recommendedModel` is the model in `roles.worker` by default. The routing shadow records, once per task, the model the scorecard would pick for that role and task kind, next to the model used. With `routing.auto` set to `true` (default `false`), `recommendedModel` is that pick, but only when the provider lists the model and it is not locked. A null, locked or unknown pick leaves the model as it was. With `routing.auto` off, `task next` makes no provider call for this.

On an empty plan (for example after `nativ init --lite`), `task next` is not an error. It returns `NO_TASKS` with the commands that add work (`task quick` or `task add`), and exits 0. With `--json` the same answer comes as `{"ready": false, "reason": "NO_TASKS", "next": [...]}`.

#### `nativ task quick`

Add a one-off task and start it in one step. It is a fast-path task, and its `origin` is `quick` in the plan.

```bash
nativ task quick "<goal>" [targetDir] --files "<globs>" --check "<command>" [-a <role>] [--json]
```

| Option | Description |
| :--- | :--- |
| `-f, --files <globs>` | Target files, required |
| `-c, --check <command>` | Verification command the gate runs, required |
| `-a, --agent <role>` | Assigned role (default `backend`) |
| `--json` | Output the created task as JSON |

Without `--files` or `--check` it refuses and exits 1. When `--check` is missing, the refusal suggests check commands: the ones from a [check pack](check-packs.md) that matches the files, or a type check, test suite or build command when none matches. Use `nativ task add` for anything that needs a description, dependencies or acceptance criteria.

#### `nativ task list`

```bash
nativ task list [targetDir] [options]
```

| Option | Description |
| :--- | :--- |
| `-a, --available` | Only unblocked tasks ready to run |
| `-s, --status <status>` | `pending`, `in_progress`, `completed` or `blocked` |
| `-m, --milestone <id>` | Milestone ID or name |
| `--fast-path` | Only fast-path tasks |
| `--json` | Output a short summary per task as JSON |
| `--full` | With `--json`, include every task field |

#### `nativ task add`

Append a task with an auto-incremented ID.

```bash
nativ task add <title> [targetDir] [options]
```

| Option | Description |
| :--- | :--- |
| `-a, --agent <name>` | Role: `backend` (default), `frontend`, `database`, `qa-tester`, `flutter-developer`, `devops-agent`, `security-auditor`, `db-migration` |
| `-f, --files <paths>` | Comma-separated target files: exact files, `dir/`, or `*` / `**` globs. A file outside the project is refused and the path is named |
| `-v, --verify <command>` | Verification command the gatekeeper runs |
| `-d, --description <text>` | Task description |
| `-m, --milestone <id>` | Target milestone (default: the active one) |
| `--deps <ids>` | Comma-separated dependency task IDs |
| `--spec-refs <refs>` | Contract anchors, e.g. `ui_specs.md#appointment-list` or `api_contracts.json#GET /appointments` |
| `--complexity <level>` | `simple`, `standard` or `complex`. Without it, nativ stores a suggested size with its reasons (file count, file risk, past failures and findings on those files, and whether the check covers them). A size you give is kept; the suggestion is shown beside it |
| `--accept <text>` | "Done when" line; repeatable, each value kept whole |
| `--acceptance-map <json or file>` | Which checks prove which `--accept` lines: JSON text, or a path to a JSON file. An invalid map is refused. A task that targets screen files with no journey check gets a warning, not a refusal, when Playwright is installed. See [Evidence](evidence.md) and [Journeys](journeys.md) |
| `--fast-path` | Route to the fast-path milestone for quick fixes |
| `--kind <kind>` | Verification kind: `unit`, `integration`, `static-config`, `docs`, `probe` or `manual`. `docs` defaults the check to `nativ check docs` |
| `--notes <text>` | Task notes; required with `--kind manual` |
| `--new-milestone <name>` | Create the next milestone with this name and add the task to it. Refused while another planned milestone is open, unless `--force` |
| `--outcome <title>` | What the customer or the business gets, in plain words. Checked as [plain text](#plain-explanations) before the task is saved |
| `--expected <date>` | The date the team gave, as `YYYY-MM-DD`. nativ never computes one |
| `--milestone-outcome <name>` | Plain-words name for the new milestone. Needs `--new-milestone` |
| `--verify-timeout <ms>` | Gate time limit for this task, 1000 to 3600000. Overrides `verify.timeoutMs` in config |
| `--retires-tests <paths>` | Comma-separated test files this task may retire, in any layout nativ recognises. The request is filed as a plan change for review, and the files stay protected until it is approved. A path that is not a test file, or that leaves the project, refuses the add |
| `--json` | Output the created task as JSON |

```bash
nativ task add "Appointment list" -a frontend --complexity standard \
  --spec-refs "ui_specs.md#appointment-list" \
  --accept "Shows name and time per row" --accept "Empty and error states shown" \
  -f src/components/AppointmentList.tsx --deps task-3 -v "npm test"
```

#### `nativ task start`

```bash
nativ task start <taskId> [targetDir] [--agent <id>] [--force]
```

Claims the task, marks it `in_progress` and records the baseline the test-integrity guard compares against. The task must be pending and its dependencies completed; a blocked task goes through `nativ triage` first, and only a person can override with `--force`. The claim records `claimedBy` (`--agent` or `$NATIV_AGENT_ID`) and `claimedAt`, so a parallel agent cannot take a task another agent holds. Running `task start` again on your own task refreshes the claim; a claim older than 4 hours counts as abandoned.

#### `nativ task show`

```bash
nativ task show <taskId> [targetDir] [--json]
```

Prints one task from the plan, or from its milestone archive when the milestone is archived. Use it for an old task instead of opening the plan. It prints the task's size and the reasons for it.

When the task holds a worktree, it prints the worktree path and the rule to read, write and run commands only inside it. For each override the task carries (see the human-only actions under [`task reclaim`](#nativ-task-reclaim)), it prints what the override lifted and whether the gate passed afterwards. Older records show the default for their action. `--json` carries the same fields.

#### `nativ milestone archive` / `restore`

```bash
nativ milestone archive <ids> --summary "Studio redesign: shell, routing, pages"
nativ milestone archive m1,m2 --summaries summaries.json [--check "npm test"] [--timeout 600000]
nativ milestone restore <id>
```

Archives finished milestones after the regression suite passes. Every task must be completed, and the working tree must be clean. The archive is written to `.ai/archive/<id>.json` and read back before the plan changes. The suite is the `regressionCommand` in `.nativ/config.json`; `--check` overrides and saves it. Default timeout is 10 minutes. Archived task ids still count for numbering and dependencies. `restore` is CLI only.

A summaries file maps each milestone id to its one-line summary, and the suite runs once for the whole batch. `.ai/` is usually not in git, so keep archive files: they are the only full copy of those tasks.

#### `nativ milestone activate`

```bash
nativ milestone activate <id>
```

Makes an open milestone the active one that new tasks join. Only the architect runs it by convention: unlike `plan edit` and `escalation resolve`, no hook denies it to other agents.

#### `nativ task reclaim`

```bash
nativ task reclaim [taskId] [targetDir] [--older-than <hours>] [--dry-run] [--json]
```

Puts `in_progress` tasks whose agent stopped (a crash or a closed session) back to `pending`. Without a task id it reclaims every claim older than `--older-than` hours (default 4). Tasks started before claims were recorded have no claim time; name them to reclaim them. A fresh claim is refused unless a person passes `--force`; that is human only, and it is recorded in the task's `overrides` list only when it actually overrode a fresh claim.

A claim belongs to `NATIV_AGENT_ID` (or `--agent` on `task start`). `task complete` and `task block` read the id from `NATIV_AGENT_ID` only; they have no `--agent` flag. With an id set, `task next` returns your own in-progress task first and skips tasks freshly claimed by another id, and `task complete` and `task block` refuse a task freshly claimed by another id. A caller with no `NATIV_AGENT_ID` is never refused because of a claim, and a claim older than 4 hours is stale and never blocks. Separately, after verification `task complete` checks the task again. For any caller, with or without an id, it changes nothing and exits 1 if the task was completed, blocked or claimed by another id meanwhile. So completing an already-completed task now exits 1 instead of rewriting it. Each parallel agent, and each extra session on the same checkout, needs its own `NATIV_AGENT_ID`. The main session and its workers are deliberately one actor: the main session starts a task and a worker completes it.

Human-only actions (`task complete --no-verify`, `task start --force`, `task reclaim --force`) record `{action, at, by}` in the task's `overrides` list. `by` is the person from `git config user.name`; with no git name it is left out and the action still runs. It is a record, not a permission, and the email is never stored. Task claims do not use the git name. The SessionStart orientation lists stale tasks. The previous agent may have left partial changes, so review the working tree before restarting.

#### `nativ task complete`

Runs the [verification gatekeeper](#verification) and completes the task only if it passes. A change that deletes or weakens tests is refused (see [Test integrity](#test-integrity)). The gate counts failures: after the third failed check in a row it blocks the task itself, with the reason "Verification failed after 3 attempts (gate)". Only you release it, with `nativ plan propose --release` and `plan approve`, or from the Studio. An agent that sees the block undoes its edits to the target files and reports. A check that runs past its time limit is not a failed attempt, so the counter does not move.

```bash
nativ task complete <taskId> [targetDir] [options]
```

| Option | Description |
| :--- | :--- |
| `-n, --notes <notes>` | Completion notes |
| `--result <sentence>` | One plain sentence on what was achieved. It is checked before the check runs, and kept for the business report |
| `--timeout <ms>` | Verification timeout (default 120000) |
| `--isolation <mode>` | Run the check in place (`none`) or in a clean copy of the repo (`clean`). Accepts `none` or `clean`. See [Verification](#verification) |
| `--clean` | Short for `--isolation clean` |
| `--no-wait` | Return the check's job id at once instead of waiting for the result. The check keeps running |
| `--no-verify` | Skip verification. *You only*: needs an interactive terminal, is denied to agents, and the MCP tool refuses it |

A full-suite check (the command the timeout detector recognises as a full suite) runs as a background job, not inside the calling process. The job is detached, so it keeps running if the caller is closed or killed. The complete call waits for the result by default; the MCP tool waits about 20 seconds and then returns the job id. A pending job does not count as a failed attempt. Calling `task complete` again on the same task and commit joins the running job instead of starting a second suite run. A passed job on the same commit and the same uncommitted changes is reused, so a repeat complete does not rerun the suite. Short checks still run inline. Check progress with `nativ job status <id>` or `nativ job wait <id>`.

After the task's own check passes, `task complete` runs each command in `checks.project` in `.nativ/config.json` and reports each one like the task check. A failing project check fails the completion. Use it for quick architecture checks that a task can break, such as module boundaries. nativ sets its own to the module-boundary, single-writer (`--strict`) and no-state-literal suites.

Before a task's own check runs, `task complete` refuses with `main_checkout_edits` when the task holds a worktree and the main checkout has uncommitted changes to its target files. Files already dirty when the task started are not counted. `--no-verify` skips this check like the other change checks.

A task with a `refactor` field runs three more checks after its own check passes. The field is set when a refactor proposal is approved (see [Refactor a hotspot](rules.md#refactor-a-hotspot)). Each finding fails the check and counts as an attempt. The extra runs use the same time limit as the check.

| Id | Checks |
| :--- | :--- |
| `NATIV-REFACTOR-001` | Behaviour: tests that passed at the start commit must still pass, and acceptance evidence must be passed and not stale |
| `NATIV-REFACTOR-002` | Exports: the names a module exports must not change unless the module map declares the new name |
| `NATIV-REFACTOR-003` | Baseline: no new violation in the changed files, no added baseline entry, and fewer entries where the file had some at the start |

Each finding names its id, module, file, line when known, the problem, the reason and the fix. Tasks without a `refactor` field run as before.

#### `nativ task block`

```bash
nativ task block <taskId> [targetDir] -r "Verification failed after 3 attempts: <short error>" [--problem "<sentence>"]
```

`--problem <sentence>` says in plain words what is not working yet. The business report lists it under open risks while the task stays blocked. It gets the same check as `--result`.

#### `nativ task escalate`

Record a contract gap in `.ai/escalation.json` and block the task until the architect resolves it.

```bash
nativ task escalate <taskId> [targetDir] -t <type> -d "what is missing" [-a <contracts>]
```

| Option | Description |
| :--- | :--- |
| `-t, --type <type>` | `contract_drift`, `schema_flaw`, `missing_credential`, `dependency_conflict` or `architectural_ambiguity` |
| `-d, --details <text>` | What is missing |
| `-a, --affected <list>` | Comma-separated affected contracts |
| `--explain <json or file>` | A [plain explanation](#plain-explanations) for the owner, saved with the escalation |

#### `nativ task propose-patch`

Propose a small contract change through the [Contract Governor](#contract-governor): additive changes are applied, destructive ones are rejected.

```bash
nativ task propose-patch <taskId> --target db_schema --op ADD \
  --path users.columns.bio --value '{"type":"text","nullable":true}' -r "profile bio"
```

| Option | Description |
| :--- | :--- |
| `--target <target>` | `db_schema` or `api_contracts` (required) |
| `--op <op>` | `ADD`, `ALTER`, `DROP` or `RENAME` (required) |
| `--path <path>` | Dot or pointer path, e.g. `users.columns.status` (required) |
| `--value <json>` | Value or schema definition |
| `-r, --reason <text>` | Why (required) |
| `--base-hash <hash>` | Reject if the contract changed since this hash |
| `--json` | Output the verdict as JSON |

#### `nativ task unlock`

*You only, in an interactive terminal.* Lift the file-scope rule for one task when it genuinely must leave its `targetFiles`. Contracts and secrets stay protected. `--revoke` re-locks and works anywhere.

```bash
nativ task unlock <taskId> [targetDir] -r "refactor touches a shared file"
nativ task unlock <taskId> --revoke
```

#### `nativ plan`

Agents cannot change the plan by hand, and a blocked task should not wait for a person to edit JSON. An agent files a change; you approve or reject it. One task per proposal:

```bash
nativ plan propose <taskId> --add-deps task-12,task-13 --reason "<why>"
nativ plan propose <taskId> --remove-deps task-12 --reason "<why>"
nativ plan propose <taskId> --notes "<text>" --reason "<why>"
nativ plan propose <taskId> --release --reason "<why>"              # blocked to pending
nativ plan propose <taskId> --acceptance-map map.json --reason "<why>"
nativ plan propose <taskId> --drop --replaced-by task-14 --reason "<why>"
nativ plan propose --refactor src/services/order.ts --files src/services/pricing.ts --verify "npm test"   # a hotspot
nativ plan approve <id>        # you only, interactive terminal
nativ plan reject <id>         # you only, interactive terminal
nativ plan list [--status proposed|approved|rejected] [--task <taskId>] [--json]
```

At least one change is required, and `--reason` is required (at most 500 characters). With `--refactor` the change is the new task, and `--reason` may be left out: the hotspot's numbers are used. `--files` and `--verify` apply only to `--refactor`; see [Refactor a hotspot](rules.md#refactor-a-hotspot). `--drop` takes no other change option. Agents also have the MCP tool `nativ_plan_propose`; there is no approve or reject tool.

Every change is checked when filed and again when you approve it, against the live plan: unknown or archived tasks, cycles, dependencies on dropped tasks, releasing a task that is not blocked, and dropping a completed task are refused. Approval re-checks under the plan lock, then applies and records who decided. Dropping a task that others depend on rewires them to the replacement, and the approval shows that before you confirm. A plan change never blocks a task, and triage never applies one.

Another agent reviews a plan change (see [Agent review and the digest](#agent-review-and-the-digest)). A release of a task blocked after three failed checks is never decided by an agent: you decide it.

To add files a task may change, use `--add-files` (at most three, project-relative, not under `.ai/` or `.nativ/`, no secret paths). It works only while the task is `pending` or `blocked`:

```bash
nativ plan propose <taskId> --add-files src/lib/a.ts,src/lib/b.ts --reason "<why>"
```

To let a task delete test files, use `--retires-tests` with paths to test files (no `..`, no absolute path). It works on a task in progress too, where it is the only change besides notes and files:

```bash
nativ plan propose <taskId> --retires-tests tests/legacy/old.test.ts --reason "<why>"
```

The architect applies a direct change with `nativ plan edit <taskId> --reason "<why>"`, plus `--add-deps`, `--remove-deps`, `--set-deps`, `--add-files`, `--retires-tests`, `--notes` or `--release`. `--retires-tests ""` clears the list. `--acceptance-map <json or file>` replaces the whole acceptance map of the task, in a proposal or a direct edit. A map that loosens the old one is held for you, as described in [Evidence](evidence.md#map-criteria-to-checks). It applies at once and is recorded in the review digest, where `nativ digest undo <id>` reverts it for 30 days. The hook denies this verb to every Claude Code agent except the architect, in every mode. That covers Claude Code agents only: a process that runs nativ from its own shell is not stopped by the hook.

You decide in the Studio too, but only when it was started from your own terminal, which holds a session key. A Studio started by an agent shows the command to copy instead. The same key guards escalation approvals. Records live in `.ai/plan_changes.json`; `nativ doctor` reports how many wait for approval.

#### `nativ plan features`

*You only, in an interactive terminal.* Writes the plan's feature map from a JSON file. Journey checks name a feature from this map. See [Journeys](journeys.md#the-feature-map).

```bash
nativ plan features <file> [targetDir] [--yes] [--json]
```

The file holds the map itself: `version` and `features`. nativ checks it, prints the features it adds and any loosening (a removed feature, a removed `code` path or a changed `reach`), and asks for a yes. `--yes` skips the question. nativ stamps `approvedAt` and `approvedBy`. Agents and runs without a terminal are refused, and the static guard denies the command to agents.

#### `nativ plan modules`

*You only, in an interactive terminal.* Writes the module map from a JSON file. The `modules` and `exports` [project rules](rules.md#module-map) read it. Without a map those rules check nothing.

```bash
nativ plan modules <file> [targetDir] [--yes] [--json]
```

nativ checks the file and refuses an invalid map, naming each problem. It prints the modules added, removed and changed, and each loosening: a removed module or package, a module that may now import another, a new entry, a new export, or a file moved out of `owns`. It then asks `Write this module map? [y/N]`. `--yes` skips the question, and `--json` prints the change as JSON after the map is written. The map is saved, under a file lock, as `.ai/module_map.json` in the project's state folder. Agents and runs without a terminal are refused, and the static guard denies the command to agents.

The format of the map and the rules for both checks are in [project rules](architecture/project-rules.md#module-map).

#### `nativ plan suggest-modules`

Prints a first module map as JSON on stdout. It writes nothing, so agents may run it. A project with workspaces, declared in `package.json` or in pnpm-workspace.yaml, gets one module per workspace package and the `monorepo` layout. Any other project gets one module per folder directly under src, app or lib (or the root when none exists) that has script files, and the `modular-monolith` layout. The suggestion copies today's imports, so remove the ones that should not exist before you save it with `nativ plan modules`. For a monolith, nativ says on stderr that the map describes today's code.

```bash
nativ plan suggest-modules [targetDir]
```

[Back to contents](#contents)

---

### Verification

#### `nativ verify`

Re-run verification for one task, a milestone or every completed task. `--all` skips archived tasks, because their old checks may no longer apply; naming an archived task or milestone explains how to restore it. A dropped task is never run: it appears as skipped, with reason `dropped`, and counts in the Skipped total in text and `--json` output.

```bash
nativ verify task-01
nativ verify --milestone m1 --timeout 60000
nativ verify --all --json
```

| Option | Description |
| :--- | :--- |
| `-a, --all` | Every completed task |
| `-m, --milestone <id>` | Every task in a milestone |
| `--timeout <ms>` | Per command (default 120000) |
| `--isolation <mode>` | In place, or in a clean copy with only the files git ships and a minimal environment |
| `--clean` | Short for `--isolation clean` |
| `--seed <n>` | Reuse this seed for every acceptance check with `seed: true` or of kind `property`, to rerun a failed run. See [Evidence](evidence.md#seeds-and-regression) |
| `--json` | Output as JSON |

**What runs, in order** (the same for `verify`, the `task complete` gatekeeper and Studio dispatch):

1. **Verify phases** from `.nativ/config.json`, in order, stopping at the first failure. A failure names the phase.
2. The task's own `verificationCommand`.
3. The **code-style check** on the task's target files (warn-only unless `codeStyle.mode` is `block`).

```json
{ "verifyPhases": [
  { "name": "types", "run": "npx tsc --noEmit" },
  { "name": "lint", "run": "npm run lint" }
] }
```

With no phases configured, verification runs the task's command. After it passes, nativ checks code
shape, contract drift and [project rules](rules.md), then checks encoding. Project rules also apply to
target files when the command is skipped.

The settings always come from the main checkout, never a task worktree's copy. If `.nativ/config.json` cannot be read, or a phase has no `name` or `run`, verification fails with a clear message instead of skipping the checks.

#### `nativ check rules`

Run [project rules](rules.md) over the checkout. Use `--files` for comma-separated paths or globs,
`--rule` for one ID and `--json` for structured output. The owner can review baseline changes with
`--accept` and an optional `--reason` in a terminal. The `modules` and `exports` rules read the module map
written by `nativ plan modules`; without one they report a note that they check nothing.

Each change to the rule baseline appends one line to `baseline-history.jsonl` in the project's state folder (`nativ where` shows the folder). A line has `at`, `taskId` when a task caused the change, `reason` (`shrink` when a completed task removed entries, `accept` for `--accept`), and the counts `byRule` and `byModule`. Without a valid module map, `byModule` has one key, `(project)`. With a map, each entry counts under its module, and an entry whose file no module owns counts under `(none)`. Lines are never rewritten, and a broken line is skipped when the history is read.

#### `nativ check docs`

Checks markdown files for drift: backticked file paths, `<PLACEHOLDER>` tokens against the file the paragraph names, setting names used in assignments or as variable references, and nativ subcommands and flags.

```bash
nativ check docs README.md CHANGELOG.md [--json]
```

Skip a line with `<!-- nativ-check-ignore -->`, or wrap a block in `<!-- nativ-check-ignore-start -->` and `<!-- nativ-check-ignore-end -->`.

#### `nativ check instructions`

<!-- nativ-check-ignore-start -->

Other tools keep their own rule files next to `AGENTS.md`. An agent in Cursor reads `.cursor/rules/`, and one in Copilot reads `.github/copilot-instructions.md`. When those files say something different, the agent follows them instead.

<!-- nativ-check-ignore-end -->

This check reads every rule file it finds and compares it with `AGENTS.md`. It reports; it never edits the files.

```bash
nativ check instructions [targetDir] [--json] [--exit-code]
```

| Finding | Level | Meaning |
| :--- | :--- | :--- |
| Contradiction | warn | A line tells agents to edit `.ai/` contracts, skip or weaken checks (`--no-verify`, "skip the tests"), read `.env` or handle secrets, run a command only a person may run, or change files outside the task |
| Stale copy | warn | Most of the file is copied from `AGENTS.md`, but `AGENTS.md` has changed since |
| Duplicate | info | An exact copy of `AGENTS.md`; a one-line pointer avoids future drift |
| No pointer | info | The file never mentions `AGENTS.md` |

<!-- nativ-check-ignore-start -->

Files read: `CLAUDE.md`, `GEMINI.md`, `WARP.md`, `.cursorrules`, `.cursor/rules/`, `.github/copilot-instructions.md`, `.github/instructions/`, `.windsurfrules`, `.windsurf/rules/`, `.clinerules`, `.roorules`, `.roo/rules/`, `.kiro/steering/`, `.junie/guidelines.md`, `CONVENTIONS.md` and `.rules`.

<!-- nativ-check-ignore-end -->

A line that says not to do the thing ("never edit `.ai/`", "do not use `--no-verify`") is not a contradiction, and neither is a line copied from `AGENTS.md`. Files nativ manages are skipped. `--exit-code` exits 1 when there is a warning, for CI. `nativ doctor` summarises the result, and the `nativ_check_instructions` MCP tool returns the same report. The check matches text, so it can miss a contradiction worded another way.

#### `nativ checks`

A check pack is a JSON file in `packs/` that detects a kind of project and suggests verification commands. Packs ship for Node and TypeScript, Python, Go, JavaScript web projects and Flutter. Packs are data only; see [docs/check-packs.md](check-packs.md) for the format.

```bash
nativ checks suggest [targetDir] [--files <list>] [--json]
nativ checks try <pack>:<check> [targetDir] [--files <list>]
```

- `suggest` lists the checks from every matching pack. `{pm}` is filled from the lockfile and `{testFile}` from the first test file in `--files`. Nothing is applied to a task.
- `try` runs one suggested check once in a clean copy and records a proof: pack, check, command hash, commit, result, duration and time. A rerun replaces the proof. With uncommitted changes, or without a clean copy, the check still runs, but no proof is recorded and a warning is printed. It exits 1 when the check fails.

`task add` without `--verify`, `task quick` without `--check` and `task next` for a task with no check print the suggested checks. A `package.json` that cannot be read is reported as a warning that names the file. A missing `packs/` folder is an error that names the paths it looked in.

#### Test integrity

The gatekeeper compares the task's diff with the baseline recorded when the task started (HEAD when none was recorded). It refuses a change that deletes a test file, moves one out of the suite, removes assertions or cases, adds a `skip` or `only` marker, or drops a test file from the `package.json` test scripts. An approved release of a blocked task does not move this baseline: it stays the commit from the task's first start, so a test deleted before the block is still caught.

The check has two levels, `block` and `off`. The profile sets the level: `prototype` is off, `solo` and `enterprise` are block. A saved `testIntegrity` wins over the profile, under `prototype` too. The owner sets it with `nativ settings set testIntegrity block` or `off`, in a terminal.

The check also reads the changed test files for weaker tests. Some findings are only warnings in 3.11.0: they are shown when the task completes and recorded, but they never stop the task. Every finding in the "Refused" row below still refuses as before.

When a person overrides a refusal with `--no-verify`, the record keeps the refused finding as a warning. Its Weakened line ends with "the refusal was overridden with --no-verify." A refusal with no warning kind, such as a weakened test script, is added with the guard's own detail. The terminal does not print "Will be refused from 4.0.0." for an overridden finding.

Runner settings are compared too. A new settings file is read against an empty text, so only what it narrows is named. A first `jest`, `vitest` or `mocha` block in `package.json` is compared the same way. A new `package.json` as a whole is not compared. Folders every project leaves out (`node_modules`, `dist`, `build`, `coverage`) are not reported.

| Result | What it covers |
| :--- | :--- |
| Refused (unchanged) | Deleted or moved test files, removed assertions or cases, an added `skip` or `only` marker, a test script dropped from `package.json` |
| Warning, refused from 4.0.0 | A weakened test that the refusal above does not cover: for example an always-true check, an early return, a commented-out test, a skip or focus marker in a language the refusal does not read, a test setting that now runs fewer tests, or a drop in the number of tests that ran |
| Review | A changed expected value, shown with its old and new value. It is marked for review when the task is a bug fix, or when the plan does not name that test. A changed value in a test the plan names is only counted |
| Not checked | A changed test file nativ cannot judge (no language reads it), and a file that could not be read. Evidence says "Test integrity not checked", never "intact" |

"Number of tests that ran" compares the passing run of the task's check with the same command at the start of the task. It runs the start copy only when the check printed a readable report and the task changed a test file, a test setting, `package.json` or a file that is not checked. A start run that fails or times out is not compared; the record says why.

A planned removal, `nativ task add --retires-tests <paths>` or `nativ plan propose <taskId> --retires-tests <paths>`, works for any path nativ recognises as a test in any of the twelve languages, and for stored snapshot files. The review decides it, or you do with `nativ plan approve <id>`; `nativ digest undo <id>` reverts an approval the review made. Until it is approved, deleting those files still fails the check. Paths must be recognised test or snapshot files, with no `..` and no absolute path.

The files it can judge are listed in `data/languages/`. See [Language files](languages.md).

[Back to contents](#contents)

---

### Code style

#### `nativ style`

Learn how the existing code is written, so workers match it. The scan is deterministic and reads only git-tracked TypeScript, JavaScript and Python files (first version scope).

```bash
nativ style scan [targetDir] [--dry-run] [--json]
nativ style show [targetDir] [--files a,b] [--json]
nativ style decide <rule> [targetDir] --follow nativ|codebase [-y, --yes]
```

- `scan` records the result in `.ai/code_style.json`; `--dry-run` only prints it. Outside a git repository it prints the reason and exits 1.
- `show` prints the recorded rules; with `--files` it prints the short style slice for those files.
- `decide` is *You only*: it refuses without a terminal and the permission rules deny it to agents. Where the codebase breaks a nativ rule (raw SQL outside the model layer, errors hidden in defaults, required settings with fallback values), you choose once per rule: follow nativ's rule or accept the codebase habit.

`style decide` records who decided in `decidedBy`, taken from `git config user.name` and left out when it is unset. The next `style decide` on the same rule shows that previous choice and who made it.

`.ai/code_style.json` records the languages found, detected formatters, measured traits per project and folder (indentation, quotes, naming, imports and similar, with their share), your rule decisions and architect-written patterns. It is written only by `scan`, `decide` and the architect.

`nativ init` runs the scan by itself on an existing git codebase with 10 or more TypeScript, JavaScript or Python files. `nativ update` hints at it when no style file exists. `nativ task next` and worker prompts carry a short per-task style summary, and the `nativ://code-style` MCP resource is read-only. `status`, `doctor`, `validate` and the Studio report the style state and pending decisions. The gatekeeper's drift check follows `codeStyle.styleDrift`.

[Back to contents](#contents)

---

### Learnings

Lessons from earlier tasks that the contracts do not capture: a setup quirk, a library gotcha, a convention. Agents propose; another agent reviews, and every decision lands in the review digest that you can undo (see [Agent review and the digest](#agent-review-and-the-digest)). `learn approve`, `reject` and `retire` stay yours. Stored in `.ai/learnings.json`.

`learn approve` and `learn reject` record who decided in `decidedBy`, taken from `git config user.name`. The field is left out when that name is unset. `learn list` shows it.

#### `nativ learn propose`

```bash
nativ learn propose "<one-line insight>" [targetDir] [options]
```

| Option | Description |
| :--- | :--- |
| `--role <role>` | Only workers with this role see it |
| `--files <globs>` | Comma-separated files, `dir/` or globs; only tasks touching them see it |
| `--task <taskId>` | The task where it came up |
| `-d, --details <text>` | Longer explanation |
| `--rule <json or file>` | Attach a [project rule with examples](rules.md#propose-a-rule-from-a-lesson) for owner approval |
| `--by <who>` | Who proposed it (default: `NATIV_ROLE`) |
| `--explain <json or file>` | A [plain explanation](#plain-explanations) for the owner, saved with the lesson |
| `--json` | Output the stored lesson as JSON |

```bash
nativ learn propose "Set the date picker locale before it mounts" \
  --role frontend --files "src/components/forms/" --task task-12
```

#### `nativ learn list`

```bash
nativ learn list [targetDir] [-s, --status proposed|approved|rejected|retired] [--role <role>] [--json]
```

`learn list` also shows the retire candidates: approved lessons with no measured gain over baseline after 8 deliveries, and lessons whose files no longer exist. Each candidate gives its reason. A lesson whose baseline is unknown (fewer than 5 earlier tasks in its role and area) is never a no-gain candidate. Lessons approved before the baseline fix get their baseline once from the tasks finished before their approval; they are never expired for no gain, but they still show up here.

#### `nativ learn retire`

*You only, in an interactive terminal.* Sets an approved lesson to `retired`. `learningsForTask` no longer attaches it to tasks, and it stays in `learn list` with its status. Agents and runs without a terminal are refused.

```bash
nativ learn retire learn-03 [-n "no longer true after the rewrite"]
```

Retire is not an undo entry in the review digest. To bring a retired lesson back, approve it again with `nativ learn approve`.

#### `nativ learn approve` / `reject`

*You only, in an interactive terminal.* Both show the full lesson (insight, details, scope) and ask you to confirm; `-y` skips the question but not the terminal check, so a headless agent cannot run them.

```bash
nativ learn approve learn-01 [-n "confirmed on two tasks"] [-y]
nativ learn reject learn-02 [-n "one-off, not a rule"] [-y]
```

If the lesson changed while you were reviewing it, nothing is decided and you are asked to run the command again. `.ai/learnings.json` is protected like the contracts: the hook flags agent edits and Claude Code asks you before any write under `.ai/`. An approved lesson travels with `nativ task next` to the tasks it fits: lessons scoped to the task's files first, then to its role, then project-wide ones, at most five.

[Back to contents](#contents)

---

### Owner delegation

Some held items wait for you by design: a plan change or lesson an agent could not settle, and a task blocked after three failed attempts. A delegation lets the project manager decide those for a set time, so the loop does not stop at each one. You record it once, in a terminal:

```bash
nativ delegate grant [--until <time>] [--scope <list>] [-y] [--json]
nativ delegate revoke [-y]        # you only, interactive terminal
nativ delegate status [--json]    # read-only, anyone
```

- **Who grants it.** Only you, in an interactive terminal. `grant` and `revoke` refuse agents and runs without a terminal, ask a yes/no question, and the hook denies them to agents.
- **How long.** `--until` takes a duration (`90m`, `24h`, `3d`) counted from now, or a date. The default is 24 hours. The maximum is 14 days, and an end time in the past is refused.
- **What it covers.** `--scope` is a comma list of `plan-change`, `lesson` and `release-blocked-task`. All three by default.
  - `plan-change` and `lesson`: the project manager may use `nativ decide` on a held plan change or a held lesson.
  - `release-blocked-task`: the project manager may release a task blocked after three attempts.
- **What it never covers.** Publishing a release, destructive database changes, credentials, forgetting state and restoring project manager rights stay yours under any delegation.
- **Where it shows.** Each decision made under a delegation names it in the review digest, and `nativ digest undo <id>` reverts it like any other entry. `nativ status` and the project manager's session context show it while it is active.
- **Ending it.** It ends at its end time, or at once with `nativ delegate revoke`. A missing or unreadable record counts as no delegation.

Without a delegation the project manager still cannot decide any held item.

[Back to contents](#contents)

---

### Agent review and the digest

Agents decide proposals too, so you are not the bottleneck for routine ones. A proposal is a lesson, a plan change (including `--add-files`), a style decision or an escalation without a patch. Run:

```bash
nativ review [--id <id>] [--kind lesson|plan_change|style|escalation] [--max <n>] [--dry-run] [--json]
nativ digest [--unread] [--kind <kind>] [--json]
nativ digest undo <id>         # you only, interactive terminal
nativ digest seen <id|all>     # you only, interactive terminal
```

- **Who decides.** `nativ review` (MCP `nativ_review`) starts a fresh, tool-less model call for each proposal. The decider is never the agent that proposed it: an architect's lesson goes to the verifier, a verifier's plan change goes to the architect. Style decisions and escalations go to the architect. The decider cannot write, run commands or propose.
- **What the decider sees.** The proposal as stored, marked as data, plus the evidence nativ chooses: the task, its checks, contract excerpts and the files it names. Any text that looks like a secret is masked first.
- **Unsure means you.** A malformed, unsure or failed answer leaves the proposal waiting for you. A rejected or approved proposal is recorded with the decider's role, provider, model and reason. A proposal held with reason `unclear-answer` or `reviewer-failed` can be reviewed again with `nativ review`, and a readable answer settles it. Holds for any other reason stay final.
- **The digest.** Every applied decision lands in `.ai/review_digest.json`: what changed, who decided, the reason and a short note. Read it with `nativ digest`, or on the Studio Review page, where unread entries are marked. Entries older than 90 days are removed.
- **Undo.** You can undo any entry for 30 days with `nativ digest undo <id>`. It restores the record to waiting, held for you, so no agent decides it again. An undo is refused with one sentence when the work has moved on, for example when a task is already in progress or done. Agents cannot undo or mark entries seen.
- **Still yours.** The rule holds these for you when the wording matches:
  - Releasing a task blocked after three failed checks, and dropping a task.
  - A destructive database change: a drop, remove, purge, erase, wipe, clear, destroy, prune, empty or discard of a table, column, row, record, index, constraint, database, schema, migration, field, collection, view, order, customer, user, account or invoice, in one sentence.
  - Any deletion, except a plain order to delete one or more whole code files by path: `delete src/a.ts`, `delete the files src/a.ts, tests/b.mjs and tests/c.mjs`, ending the text or a full stop. Any other form, a passive (`src/a.ts is deleted`) or a clause after the paths is held.
  - A code file has one of these endings: ts, tsx, js, jsx, mjs, cjs, css, html or md. A folder, or a json, yml or yaml file, is never excused.
  - A credential, and anything an agent cannot classify.
  - Owner overrides: `learn approve`, `reject` and `retire`, `plan approve` and `reject`, and `style decide`.

  The rule looks for words, so some wordings can be missed. An item it misses goes through the normal agent review and appears in the digest, where you can undo it.

  An active [owner delegation](#owner-delegation) lets the project manager decide held plan changes and lessons and release a blocked task after three attempts. Those decisions carry the delegation in the digest.
- **Reviews start on their own.** A few seconds after an agent files a proposal through a hooked CLI (Claude Code, Codex, Gemini, Cursor, OpenCode or Antigravity), a background `nativ review --auto` reviews what is waiting, with or without Studio open. It waits for a review already running rather than skip, and stays out while the queue runs the loop, which reviews on its own. Studio also starts reviews when a proposal file changes. `review.auto: false` in `.nativ/config.json` turns both off; then run `nativ review` yourself.
- **Running it yourself.** If another review holds the lock, `nativ review` says it is waiting, then reviews the records that still wait. If the wait gives up with the lock still held, it prints that the run was skipped and lists the records still waiting. It prints "Nothing to review." only when no record waits.
- **Studio.** The Review page shows the queue and the digest.
- **Models.** Reviews use the model set in `roles.<role>` in `.nativ/config.json`. The old `review.models` key is ignored, and `nativ doctor` names its replacement.

The limits, plainly: the separation is enforced in nativ's code: the decider is started by nativ, nothing accepts a verdict from a caller, and the rules run before any model. It is convention where a process on your own account can bypass nativ: it can import nativ or edit `.ai/` directly (the hook flags this for Claude Code agents), and a fake `claude` on your `PATH` could answer reviews. A proposal's text can also try to sway a decider; the rules and the digest with undo are the protection, not the model's judgement alone.

[Back to contents](#contents)

---

### Plain explanations

A request that waits for you can carry a plain explanation for the owner. It is written in everyday words, so it has no ids, file names or code terms. Requests that accept one: `nativ plan propose` (`--explain`), `nativ learn propose` (`--explain`) and `nativ task escalate` (`--explain`). The value is JSON text, or a path to a JSON file. The MCP tools take the same object.

Every field is required:

| Field | What it holds |
| :--- | :--- |
| `question` | One question that ends with `?`, up to 120 characters |
| `yesEffect`, `noEffect` | What changes for people if you say yes, or no. Up to 200 characters each |
| `yesLabel`, `noLabel` | The action each choice names, up to 32 characters. They must differ, and `yes`, `no`, `approve` or `reject` alone is refused |
| `riskLevel` | `low`, `medium` or `high`. `unknown` is accepted only when a reviewer or a rewrite writes the explanation |
| `riskReason` | Why that level, up to 200 characters. Empty only when `riskLevel` is `unknown` |
| `reversible` | `yes`, `partly` or `no`. `unknown` is accepted only from a reviewer or a rewrite |
| `reversibleNote` | How the way back works, up to 200 characters. Empty only when `reversible` is `unknown` |
| `advice` | `yes`, `no` or `none` |
| `adviceReason` | Why, up to 200 characters. Not checked when `advice` is `none` |

Example of the shape, not a real request:

```json
{"question": "Should shoppers see pickup hours?", "yesEffect": "Shoppers see the hours on the product page.",
 "noEffect": "Pickup hours stay hidden until a later update.", "yesLabel": "Show the hours",
 "noLabel": "Keep them hidden", "riskLevel": "low", "riskReason": "Only text changes on one page.",
 "reversible": "yes", "reversibleNote": "The hours can be removed again in one change.",
 "advice": "yes", "adviceReason": "It answers a common question."}
```

The check refuses text that reads as code: ids such as `task-12`, file names and paths, backtick quotes, camelCase or snake_case names, command flags, function calls and commit hashes. It also refuses internal terms such as "worktree", "schema", "endpoint", "refactor", "CLI", "API contract", "verify command", "target files" and "regex". In the question and both effects it also refuses phrases that describe the work, such as "the plan", "the scope" and "the request", because they should say what changes for people. A refused explanation is not filed, and the message names each field to fix.

A request filed without an explanation is still filed. Until one is saved, the owner sees "no plain explanation yet".

Explanations are saved in the state folder, next to the plan and the other records. Each one belongs to one version of its request. Saving a new one for the same request replaces the old one, and the file keeps at most 500 entries.

#### `nativ explain`

Shows the plain explanation of a request. When no explanation is saved for the current version, it writes one through the architect's model, checks it and saves it. It never approves, rejects or changes the request.

```bash
nativ explain <kind> <id> [targetDir] [--again] [--json]
```

| Kind | The id is |
| :--- | :--- |
| `plan-change` | The plan change id, for example `pc-12` |
| `lesson` | The lesson id |
| `style` | The style rule name |
| `escalation` | The escalation id |
| `release` | The id of a blocked task |

`proof` and `access` are listed as kinds, but nothing is stored for them yet, so nativ reports that no record has the id.

| Option | Description |
| :--- | :--- |
| `--again` | Writes a simpler explanation from the one shown now, with shorter sentences and everyday words |
| `--json` | Prints the stored record as JSON, with the author and the time it was saved |

The output shows the question, the yes and no effects, the risk, whether it can be undone, the advice, and who wrote it. Writing a new explanation calls the model set for the architect role, so that role needs a provider (see [Models](configuration.md#models)).

#### Outcome text

Tasks and milestones carry plain text for the business report. Each one gets the same check as an explanation:

| Where | Field | Limit |
| :--- | :--- | :--- |
| `nativ task add --outcome` | What the customer or business gets | 120 characters |
| `nativ task add --expected` | The date the team gave, `YYYY-MM-DD`, a real calendar day | Never computed |
| `nativ task add --milestone-outcome` | The new milestone's name (needs `--new-milestone`) | 120 characters |
| `nativ task complete --result` | One sentence on what was achieved | 200 characters |
| `nativ task block --problem` | One sentence on what is not working yet | 200 characters |

A refused text changes nothing, and the message names what to write. The business report reads these fields; see [`nativ scorecard`](#nativ-scorecard).

### Escalations and triage

A worker that finds a contract gap escalates (`nativ task escalate`) and stops. The gap is then resolved by the architect, or first assessed by triage. [docs/self-healing.md](self-healing.md) walks through the whole hands-free loop: claims, retries, triage, reclaiming stuck tasks and notifications.

#### `nativ escalation resolve`

```bash
nativ escalation resolve <escId> --notes "<how it was settled>" [--release] [--json]
```

The architect settles an escalation with a written note. `--release` also moves the blocked task back to pending. The resolution is recorded in the review digest, where `nativ digest undo <id>` reverts it for 30 days. The hook denies this verb to every Claude Code agent except the architect, in every mode, with the same Claude Code-only limit as `plan edit`.

```bash
nativ escalation settle <escId> --notes "<how it was settled>" [--release] [--to architect] [--json]
```

`settle` takes the same `--notes` and `--release`. With `--release` it moves the escalated task from blocked back to pending, unless the task is locked after three attempts: then only you, or an active [owner delegation](#owner-delegation), may release it. `--to architect` passes the escalation on instead. An escalation that is for you (a database change, a credential) is refused here with or without `--release`: run `nativ triage <escId>` instead.

#### `nativ triage`

Run the strategist (Claude by default, see [Providers](#providers)) on pending escalations: it proves safe additive fixes in a sandbox, or gives you a four-part decision card (what the user would see, why, what is affected, options).

```bash
nativ triage [escalationId] [targetDir] [options]
```

| Option | Description |
| :--- | :--- |
| `-a, --all` | Triage every pending escalation (report only, no prompts) |
| `--apply` | Write sandbox-proven additive patches and unblock their tasks |
| `--threshold <policy>` | `safe_contracts_only` (default) or `all_non_destructive` |
| `--json` | Output evaluations as JSON (no prompts) |

`--all` lists each escalation it skips, with the reason. Escalations still at the project manager stage are not triaged: the project manager settles them or passes them on. One that is for you is the exception: `nativ triage <escId>` accepts it by id, and `--all` gives that command as its reason. Escalations already past architect review stay out of `--all`.

When an escalation is settled, its resolution notes reach the next worker on that task as `priorEscalations`.

#### `nativ notify test`

nativ can tell you when it needs you: when triage returns `REQUIRE_HUMAN_DECISION`, and when the circuit breaker blocks a task. Each escalation is announced once. Add a webhook (Slack, Discord, ntfy or any JSON endpoint) or a local command to `.nativ/config.json`, which git ignores, so a webhook token stays on your machine:

```json
{ "notify": { "webhook": "https://hooks.slack.com/services/...", "events": ["human_decision", "circuit_breaker_tripped"] } }
```

The webhook receives JSON with `text` (Slack, ntfy) and `content` (Discord), plus a fixed set of fields: `event`, `taskId`, `escalationId`, `summary`, `question`, `options`, `project`, `nextStep` and `at`. Nothing else is sent. Each text is masked first: known key formats, nativ's saved keys, and key values in your environment and `.env` files. Webhooks must use `https://` (plain `http://` only to `localhost`). A `"command"` receives the same JSON on stdin and in `NATIV_NOTIFY_JSON`, e.g. `"command": "notify-send nativ \"$(jq -r .text)\""`. `nativ notify test` sends a sample; delivery failures never stop the workflow and are recorded in `.nativ/notify-state.json`.

[Back to contents](#contents)

---

### Database

Masked and structure-only: credentials stay inside the local nativ process, and row data is never read. Connections come from your `.env` files; see [Environment variables](#environment-variables).

#### `nativ db status` / `inspect` / `diff`

```bash
nativ db status [--json]                                 # dev/prod health, engine, latency, table count
nativ db inspect [-e dev|prod] [-t <table>] [--json]     # columns, types, keys, indexes
nativ db diff [--target prod|contract] [--exit-code]     # drift; --exit-code fails CI on drift
```

`nativ db diff --target contract` compares the dev database with `.ai/db_schema.json`.

#### `nativ db sync`

*You only.* Copy a live schema (structure only) into `.ai/db_schema.json`. It previews unless `--yes` is given, and `--yes` needs an interactive terminal; changing the contract is an architect decision you approve.

```bash
nativ db sync [-s dev|prod]          # preview
nativ db sync --yes                  # write
```

[Back to contents](#contents)

---

### Contract drift

Agents add a route "while they are at it", and contracts get redesigned while the code stays behind. The contract drift check compares the code with `.ai/api_contracts.json` and the `## Component Map` table in `.ai/ui_specs.md`, and reports three kinds of drift:

- **Served but not in the contract:** a route the code serves that the API contract does not list.
- **In the contract but not served:** an API contract route no code serves.
- **Component Map drift:** a Component Map row whose file does not exist, or whose file does not define the component.

#### `nativ contract diff`

```bash
nativ contract diff [targetDir] [--only api|ui] [--files <list>] [--json] [--exit-code]
```

| Option | Description |
| :--- | :--- |
| `--only <part>` | Check only `api` or only `ui` |
| `--files <list>` | Comma-separated files: report drift only in these. Skips contract routes that are not served |
| `--json` | The report as JSON |
| `--exit-code` | Exit 1 when any drift is found, for CI |

Routes are read from the code without running it, for JavaScript and TypeScript:

| Framework | What is read |
| :--- | :--- |
| Express, Koa router | `app.get('/path', handler)` and the other verbs, `router.route('/path').get(...)`, `app.use('/prefix', router)` across files, `new Router({ prefix })` |
| Fastify | Verb shorthands, `fastify.route({ method, url })`, `register(plugin, { prefix })` |
| Hono | Verb calls, `new Hono().basePath('/api')`, `app.route('/prefix', subApp)` |
| NestJS | `@Controller('path')` with `@Get()`, `@Post()` and the other verb decorators, and `app.setGlobalPrefix()` |
| Next.js | `app/**/route.ts` exports (`GET`, `POST`, ...) and `pages/api/**` files |

Parameter styles match each other: `/users/:id`, `/users/{userId}` and `/users/[id]` are the same route. A contract path may leave out the contract's `baseUrl`. Calls on HTTP clients (axios, ky, fetch wrappers), test and spec files, comments and build folders are not read. A route whose mount prefix could not be traced matches a contract route that ends with it. The API side needs the `contracts` part and the UI side the `design` part.

API drift is read for JavaScript and TypeScript only. When the project has a Python, Java, Kotlin, Go, Ruby, PHP, C# or Rust backend with a web framework, the report says `API drift not checked` for that language and lists no missing routes, since a route may be served by code nativ cannot read. Served routes it can read are still compared. `nativ evidence` and `nativ doctor` (`contracts:drift`) say the same.

#### The gates

| Gate | What it checks | In `block` mode |
| :--- | :--- | :--- |
| `nativ task complete` | Drift in the task's target files | The check fails with the reason |
| `nativ worktree merge` (and Merge in the Studio) | Drift in the files the agent branch changed | The merge is refused; `--force` still bypasses the gatekeeper |
| The queue's milestone check | The whole project, missing contract routes included | The check fails, and the fix round gets the drift as failures |

`contractDrift.mode` (default `warn`) sets the gates for served routes and Component Map drift, and `contractDrift.missingRoutes` (default `warn`) sets the milestone check for contract routes that are not served. In `warn` mode the drift is printed and the gate passes. A check that cannot run never blocks. To keep drift that is intended, update the contract (`nativ task propose-patch`) or add the route to `contractDrift.ignore`.

[Back to contents](#contents)

---

### PR evidence

A pull request shows the diff. It does not show what the change was meant to do, whether the checks ran, or whether the agent stayed inside its files. `nativ evidence` collects what nativ recorded about the work into one Markdown block for the pull request description. It only reads: nativ never pushes or opens a pull request.

#### `nativ evidence`

```bash
nativ evidence <ids...> [--base <ref>] [--out <file>] [--json] [--dir <dir>]
```

| Option | Description |
| :--- | :--- |
| `<ids...>` | Task ids or milestone ids. A milestone stands for its live tasks; dropped tasks are left out |
| `--base <ref>` | Also compare the branch with this ref (for example `main`) and list the files no listed task targets |
| `--out <file>` | Write the pack to a file instead of printing it |
| `--json` | The pack as JSON |

For each task the pack shows:

| Part | Where it comes from |
| :--- | :--- |
| Acceptance criteria | The plan |
| Gate | Every gate run for the task: the last result, the phase that failed and the number of runs. A task completed with `--no-verify` is flagged and never shown as passed |
| Scope | The files the task changed against its `targetFiles`. `task complete` records the list before it clears the task's start commit; an unfinished task is read from git. After an approved release of a blocked task, the scope and no-change checks count from the first start after the release, so commits of other tasks made in between do not count. A plain restart or `task reclaim` keeps the original start |
| Hooks | Writes the hooks blocked or warned about for the task, by rule |
| Contract drift | The [contract drift](#contract-drift) check in the changed files |
| Verifier | The verifier's latest [verdict](#nativ-verdict) with the findings it filed in that round, and every finding filed for the task. A verdict older than the task's latest completion is marked stale |
| Escalations | The task's escalations and their status |
| Cost | Spend reported by the API for native runs, else nativ's estimate, marked as one |
| Risk | Every covered file ranked by [risk](#nativ-risk); the Markdown lists the top 10 under **Review these first** |

#### `nativ verdict`

```bash
nativ verdict <taskId> [targetDir] --result pass|fail [--criterion <id>] [--note <text>]
```

The verifier's last step: it files one finding per defect with `nativ finding add`, then records its verdict. A `fail` is refused until at least one finding was filed for the task since it last completed, so every fail points at defects. The verdict stores the result and the count of that round's findings by severity, never free text.

| Option | Description |
| :--- | :--- |
| `--result <result>` | `pass` or `fail`. Required |
| `--criterion <id>` | Decide this review criterion of the task instead of the whole task. Only the verifier, the project manager or a person may run it. See [Evidence](evidence.md#review-criteria) |
| `--note <text>` | A short note with the decision, at most 300 characters | A task that completes again after a verdict needs a new one. Verdict counts include only open findings; see [`nativ finding`](#nativ-finding).

#### `nativ finding`

```bash
nativ finding list [--json]
nativ finding answer <findingId> --as accepted|declined --reason-kind settled|mistaken|fixture-change|other
```

`finding answer` settles a finding the verifier filed, as `accepted` or `declined`. The reason kind says why: `settled`, `mistaken`, `fixture-change` or `other`. There is no free text. It is recorded as its own event, so an answered finding no longer counts as a finding in the risk ranking, evidence pack or scorecard. The project manager and the owner can run it. A verifier or worker agent is denied by the hook. An unknown finding id, outcome or reason kind is refused, and the message lists the allowed values.

`finding list` shows each finding's state (open, accepted or declined) and its reason kind, and `--json` returns the same fields. An open finding whose fix task is completed is marked `fixed-by:<task-id>` (`fixedBy` in `--json`). The fix task may be live or in an archived milestone. The list then ends with a line that counts these findings and names `nativ finding answer`. Nothing is answered automatically. If an archive file is missing or unreadable, the list still shows every finding and prints one warning on stderr for that archive. Verdict summaries and the milestone check count only open findings, and a `fail` verdict is still refused when no open finding was filed since the task last completed.

#### `nativ risk`

```bash
nativ risk <ids...> [--base <ref>] [--all] [--limit <n>] [--json] [--dir <dir>]
```

A diff lists files in path order, so a one-line change to a login check sits among test fixtures. `nativ risk` ranks the same files the evidence pack covers, riskiest first, and says why. Every point comes from something nativ recorded or a path rule; no model is asked, so the same work always gets the same score. The evidence pack's Markdown opens with the top 10 under **Review these first**, and its JSON carries the full ranking as `risk`.

| Option | Description |
| :--- | :--- |
| `<ids...>` | Task ids or milestone ids, as for `nativ evidence` |
| `--base <ref>` | Rank the whole branch diff against this ref, and flag the files no listed task targets |
| `--all` | Also list low-risk files; by default only high and medium are listed |
| `--limit <n>` | List at most this many files |
| `--json` | The ranking as JSON: each file's score, level, tasks, line counts and reasons |

| Signal | Points |
| :--- | :--- |
| Contract drift reported in the file | 5 |
| Verifier finding filed on the file | 5 high, 3 medium, 1 low |
| Secret or key file | 5 |
| nativ contract file, or agent hook and permission config (`.claude/settings.json`, Cursor and OpenCode hooks, `.mcp.json`) | 4 |
| A hook blocked or warned about a write to the file | 3 |
| Outside the task's target files, or (with `--base`) targeted by no listed task | 3 |
| Auth, sessions, tokens, secrets or permissions in the path; database migration or schema | 3 |
| The task skipped its gate (`--no-verify`) or its last gate run failed | 3 |
| The verifier failed the task | 2 |
| CI, build or deploy config; dependency manifest; agent instruction file | 2 |
| 300 or more changed lines (100 or more: 1) | 2 |
| No gate run, no verdict, or a stale verdict on a completed task; no test file changed alongside a code file | 1 each |

A file scoring 6 or more is **high**, 3 to 5 **medium**, and lower **low**. The task-level signals (gate, verdict) count only on code and config files, not on docs, tests or lockfiles. Path rules match words, so a file the rules do not recognise as sensitive can still need a close read.

nativ's own records (plan, ledger, telemetry, the event log) are left out of the file lists; contract, settings and secret files stay in. Every line passes through secret redaction. A large task's file list is recorded up to the event log's line limit; the pack says how many were left out, and `--base` checks them. Tasks in archived milestones are not covered.

[Back to contents](#contents)

---

### Worktrees

#### `nativ worktree`

Run independent tasks in parallel, each in its own git worktree. By default the state lives outside the repository, and worktrees are created under `<home>/worktrees/<id>/` (see [Where project state lives](#where-project-state-lives)). In legacy mode, a worktree uses the main checkout's `.ai/` and `.nativ/` folders, so every agent works from one shared state.

```bash
nativ worktree create <taskId> [--json]
nativ worktree list [--json]
nativ worktree merge <taskId> [-f] [--json]      # Safe Merge Gatekeeper; -f bypasses it
nativ worktree remove <taskId> [-f] [--json]     # discards the branch
```

`worktree create` makes the folder for a task. While it exists, `task next` and `task show` print its path, and an agent working in it is told to read, write and run commands only there. The Bash guard described under [Role enforcement](#role-enforcement) is best-effort; `task complete` refuses edits left in the main checkout as the backstop.

Agent branches (`agent/task-*`) are local. `worktree merge` merges into the branch you have checked out and deletes the agent branch; then push your own branch. nativ never pushes. Give each parallel agent its own `NATIV_AGENT_ID`.

Without `--force`, `worktree merge` refuses when:

- the plan cannot be read, so the task's status and check record cannot be checked;
- nativ has no record of a passing check for the task, for example a task completed before 3.9.0;
- the worktree's commit or any file in it changed after the last passing check. Files the check itself wrote do not count as a change;
- nativ cannot read the worktree's commit.

The refusal names what to do. `--force` skips these checks and the combined check below. A follow-up change to a completed task needs a new or reopened task, which is checked again.

#### Combined check

Before the branch moves, `worktree merge` checks the combined result. The Studio's Merge action and the queue do the same. It merges the task's branch into the receiving branch in a temporary checkout, then runs these checks there, in order:

1. the verify phases, when the project sets any;
2. the task's own check;
3. `checks.project` from the settings;
4. the checks of completed tasks merged since the worktree was created.

Each command runs once, even when more than one of these names it. `none` and `skip` are not run. Acceptance maps and code style checks do not run again here.

The combined check runs only when the receiving branch moved since the worktree was created. When nothing merged since then, or the task's work is already in the branch, the merge runs without it.

- **Pass.** The branch moves to the combined commit, and the merge record keeps the checks that ran.
- **Clash.** The checks pass alone but fail combined. Nothing moves. The message names the other task, or `other changes on <branch>` for work merged by hand. A completed task goes back to pending, and its worktree is moved to the combined code so the agent can fix it there.
- **Timeout.** A check ran out of time on the combined result. Nothing moves; run the merge again.
- **Fails without combining.** A check also fails in a fresh checkout of its own side, the agent branch or the receiving branch. Nothing moves and no task is blamed. Fix that first, or merge with `--force`.

A third clash against the same base blocks the task. A person releases it with `nativ task start <taskId> --force` in a terminal.

Merges of one project wait for each other, in this process or another. A merge that waits behind one running for two hours is refused.

`--force` skips the combined check and the checks above, and still records the merge. Commits merged by hand with `git merge` are not checked combined. They count as other changes when a later merge clashes with them.

Parallel agents share your Claude usage limit; two or three at a time is a sensible default on a subscription.

[Back to contents](#contents)

---

### Queue

#### `nativ run`

`nativ run [targetDir]` starts the queue. The target must be an existing
directory. For a directory named after a subcommand, pass its absolute path.
Use `--concurrency <n>`, `--engine <engine>` and `--detach` only at startup.

```bash
nativ run --detach
nativ run status --json
nativ run pause
nativ run pause --resume
nativ run stop
```

Use `nativ run stop` for queue workers and `nativ stop` for agents working in chat.

<a id="nativ-queue"></a>

#### Run controls

Runs the plan in the background with no chat open: parallel workers, each finished task merged into a milestone branch `nativ/<milestoneId>`, then the milestone check, documenter and archive. It pauses at a usage limit and resumes at the reset; a pause is not a failed attempt.

```bash
nativ run [targetDir] [--concurrency <n>] [--engine <engine>] [--detach]
nativ run stop [targetDir] [--now]          # --now aborts the active runs
nativ run pause [targetDir] [--resume] [--after-step] [--json]
nativ run status [targetDir] [--json]
nativ stop [targetDir] [--task <id>] [--clear] # asks chat-run agents to stop; queue workers ignore it
```

`nativ run pause` is an owner pause: the running queue dispatches nothing new, and its active runs finish. `nativ run pause --resume` clears it. It works from the command line without a key. In the Studio, starting, stopping and pausing the queue, and aborting a task, need the Studio's owner key; without it the request is refused with `HUMAN_KEY_REQUIRED` (403). The same route is `POST /api/pipeline/queue/pause` with `{ "resume": true }` to resume.

Merge a finished milestone yourself with `git merge nativ/<milestoneId>`; the queue never changes your checked-out branch. Settings live under `queue` in `.nativ/config.json`. See [docs/queue.md](queue.md) for the milestone flow, holds and the usage-limit pause.

#### `nativ scorecard`

Shows, per role and model, how often a task passed on its first try, how far its changes stayed in scope, and what it cost. It reads the activity log and never changes the plan.

```bash
nativ scorecard [targetDir] [--by role|model|effort|both] [--milestone <id>] [--since <YYYY-MM-DD>] [--task <id>] [--json]
nativ scorecard [targetDir] --hotspots [--since <YYYY-MM-DD>] [--json]
nativ scorecard [targetDir] --report <this-week|last-week|milestone> [--milestone <id>] [--json]
```

`--report` prints the business report as plain text, ready to copy. `--json` prints the same fields as a JSON object. Weeks run Monday to Sunday in this computer's time zone. `milestone` needs `--milestone <id>`, and an archived milestone counts. The report reads stored records only and makes no model call. It has these parts:

- **Results**: the plain result of each task finished in the period. A finished task with no plain result is counted under "What is missing", and its technical title is never used.
- **Quality**: how many finished tasks were checked by the verifier, how many passed, how many failed and how many were not checked. Only a pass counts as passed. Problems found are counted by high, medium and low.
- **Cost**: the sum of the recorded AI cost. Records with no price are named as missing, and when nothing is priced it says no cost estimate is available. It never shows zero for an unknown cost.
- **Open risks**: the plain problem of each task still blocked at the end of the period, and each request on hold at high risk.
- **What is missing**: every fact the records do not hold, in words.

`--task <id>` lists every attempt for one task. The Studio Scorecard page shows the same numbers.

`--hotspots` replaces the table with the hotspot report: files ranked by completed task changes, findings, baselined violations and lines over the 300-line limit, grouped by module. Here `--since` is the first day of the period, which is 30 days before now by default, not a filter on events as in the table. `--json` prints `{ since, hotspots }`, and each hotspot carries its path, module, score and the facts behind each part. The method and its limits are in [Hotspots](rules.md#hotspots).

Time: each task gets a wall time (first to last recorded event), an active time (wall time minus check attempts and waits), and the time in checks, PM questions and your decisions. Groups show the median wall and active time. A task with no timing events reads "not measured", never 0. A decision wait is recorded only for a card opened with `--proposal <id> --task <taskId>`; a card without both is not timed.

Trend: after the table, `nativ scorecard` prints one line per group comparing the first-try rate of its last 5 tasks with the 5 before. With too few tasks it says "too few tasks" instead of a change.

Judge agreement: when the judge has run (see `nativ eval judge`), the scorecard prints how often the judge agreed with your ratings. Below 10 of your ratings it says the judge is uncalibrated. `--json` carries the same fields as `judgeAgreement`.

Judge score: with `evals.judgeEachTask` on, the judge scores each task's diff at the milestone check. The scorecard shows the mean score by role and by model.

Routing: the Routing section lists the tasks that have a shadow pick, how often the pick equalled the model used, and for the others how often the cheaper pick would have passed first try. It says "not enough data" when there is too little to compare.

Owner profile: `nativ scorecard --pm` shows the owner decision profile. It gives the agreement rate between nativ's predictions and your decisions on plan changes, and how many decided items had no prediction. The profile is in shadow mode: nothing approves, rejects or skips an item on a prediction.

Who gets credit:

- A task that never started (no claim, no activity and no check) is left out of every group.
- A finished task with no recorded agent is counted in a separate "Not recorded" line, never in an "unknown" group. Work finished before nativ logged who did it lands there.
- A group with no recorded model reads "model not recorded".
- Tasks of archived milestones are scored as completed, and keep the agent recorded for them.
- A helper or sub-agent (for example a generic agent type) is credited to the agent that spawned it, with that agent's role, task and model. It is not shown as a role of its own.
- When a task was started by one session and worked by another agent, the agent that did the work is credited.

The Studio exposes the usage-limit window at `GET /api/pipeline/usage`. Its `share` is the fresh tokens spent in the current window divided by the largest fresh-token count seen before a limit hit, capped at 1. With no limit hit observed yet, `basis` is `not-measured` and `share` is `null`.

[Back to contents](#contents)

---

### Studio, tests and benchmarks

#### `nativ studio`

A local dashboard in your browser, at <http://127.0.0.1:4790> by default, with live updates. It runs only on this computer. Core runs in the terminal and the Studio host runs as its own process. The browser signs in through a sign-in link that `nativ studio` opens. The link works until Studio stops, so do not share it, and Studio stays signed in until it stops. Pressing Enter in that terminal prints the same link again. Ctrl+C ends it. It loads nothing from the internet.

```bash
nativ studio [targetDir] [-p, --port <port>] [--no-open]
nativ studio --legacy [targetDir] [-p, --port <port>] [--no-open]
```

- `--legacy` opens the previous Studio page at <http://localhost:4983>.
- If the new Studio files are missing from the install (a source clone, for example), nativ says so and opens the previous Studio.

`nativ db ui` still opens the previous Studio page.

#### The new Studio

The new Studio is written for a business owner. Its five pages are **Overview**, **Agents**, **Tasks**, **Activity** and **Models**, and the gear opens **Settings**. Overview is a weekly report with **Needs you**, **Finished**, **In progress**, **At risk** and **Cost**. **Needs you** lists questions, one decision card each, with **If you say yes**, **If you say no**, the risk and the advice. **Technical details** on a card is closed by default. **Activity** has **Updates**, **Past decisions** (with undo where Core allows it) and **Reports** (with **Copy report**). An agent can be messaged from **Agents → Directory**.

**Settings → Technical** is one closed area with its tools: worktrees, code changes and file risk, usage, benchmarks, transcripts and raw logs, the agent run timeline, providers and keys, triage, project limits, database and previous Studio, and add task. **Ctrl K** (**Cmd K** on a Mac) opens **Find a page** on every page, and **/** focuses the search on Tasks.

Changing a provider key in Studio needs a code from the terminal. Studio prints `Studio code to add a key for Claude API: 482913 (valid 2 minutes)` in the terminal where `nativ studio` runs. Type the six digits in Studio. The code is valid for 2 minutes, and three wrong codes wait 30 seconds, then 2 minutes, then 10 minutes. A key set by a `NATIV_` variable cannot be changed in Studio.

The code protects against a stolen browser session. It does not protect against a hostile program: a program running under the same user account of this computer can reach what that user can reach. Only the database browser, schema drift and migrations stay on the computer, in the previous Studio.

The page table below describes the previous Studio (`nativ studio --legacy`), which shows one line saying it is deprecated. For the new Studio in detail, see [live monitoring](../studio/docs/live-monitoring.md).

| Page | Shows |
| :--- | :--- |
| **Home** | Mission Control: what needs you, the agents running, usage and spend, in tiles you can show or hide. Run queue and Pause all are here |
| **Customize home** | Which Home tiles show, and comfortable or compact density, with a live preview |
| **Activity** | One lane per agent seen recently, a live feed, and each run's console, transcript or task changes |
| **Review** | **Code to review**: the active milestone's changed files ranked by [risk](#nativ-risk), each with its reasons and a button that opens the task's diff. Then the proposals waiting for a decision, and the digest of applied decisions |
| **Tasks** | One milestone at a time, newest completed first |
| **Flow** | How the work connects and how the run actually happened |
| **Agents** | Every agent with its role, provider and model |
| **Models & providers** | Each role's provider, model and effort, and how each provider is connected |
| **Transcript** | The turn-by-turn record of a run |
| **Scorecard** | First try, scope, cost and quality per role and model |
| **Worktrees, Benchmarks, Database** | Branches, performance and schemas |

Press **Ctrl+K** (or Cmd+K or `/`) to open the search palette. The theme button switches light and dark.

The **Activity** page sits in the Now group, between Home and Tasks. Its window chips show the last 30 minutes, 2 hours or today. Buttons open a run's console or transcript, or a task's changes, in the inspector. For a chat-run task without a worktree, changes are counted since the task started, so they can include your own edits.

**Review and Mark all good.** Mark all good approves the low-risk proposals in one step: lessons, and plan changes that only edit dependencies or notes. Held items and anything else stay for you to decide one by one. The approval shows an Undo for the next 10 minutes. Each applied decision can still be undone for 30 days with `nativ digest undo <id>`.

**Pause and run.** Pause all after step, on Home, pauses the queue. Each running agent stops after its current step and is held, and nothing new starts. A paused queue shows in the top bar. Run queue on Home resumes it, and the held agents continue. The terminal equivalent is `nativ run pause --resume`.

**Sign-in pause.** When a provider's sign-in expires, its agents pause and a sign-in card appears. The pause is not a failed attempt. nativ rechecks the sign-in every minute and resumes those agents by itself once it works.

**Inbox.** The message box on the right sends a note to one agent. The agent reads it before its next step (see [Owner inbox](#hooks-on-each-cli)). Sending needs the Studio opened from your own terminal.

**Transcript.** Pick a run to see its steps. Filters show everything, messages, tool calls or file changes. While a run works, new steps appear as they happen. Download saves the run's transcript as a `.jsonl` file.

**Models and providers.** Each role picks a provider, a model and an effort level. A model marked "no access" is locked: nativ found no subscription or API key for its provider. Save stays off until each locked model is changed. Connect starts a CLI's own sign-in (Claude Code, Codex CLI, Gemini CLI or Antigravity) and waits for the browser. An API key you type is saved once in your system credential store, never in the project's `.env`. Disconnect removes that saved key. A key set by a `NATIV_*_API_KEY` environment variable is never written by nativ, and the page names the variable instead of showing its value. Connect, key entry and Disconnect need the Studio opened from your own terminal.

#### `nativ watch`

A live view for a split terminal pane next to your chat. Each agent gets one row with its task, status, last action, files and tokens, and the latest events follow. It works with no Studio running.

```bash
nativ watch [targetDir] [--plain] [--json] [--task <id>] [--window <minutes>]
```

| Option | Description |
| :--- | :--- |
| `--plain` | One line per new event, no screen redraw (the default when output is not a terminal) |
| `--json` | Each new event as stored, one per line |
| `--task <id>` | Only that task's lanes and events |
| `--window <minutes>` | Lanes seen in the last N minutes, 1 to 1440 (default 30) |

Press Ctrl+C to exit. An unknown value shows `-`, never an estimate.

#### `nativ runs`

Every agent run the Studio dispatches is recorded turn by turn: what the agent said, which tools it called with what input, what came back, and what each turn cost. The record is one JSON line per event in `.nativ/runs/transcripts/<runId>.jsonl`, so you can replay a run, see where it went wrong, and compare two runs of the same task. Both engines write the same format. The native engine records every model turn and tool call; the cli engine records what Claude Code's event stream reports.

```bash
nativ runs list [targetDir] [-t, --task <taskId>] [-n, --limit <count>] [--json]
nativ runs show <run> [targetDir] [--full] [--json]
```

| Option | Description |
| :--- | :--- |
| `-t, --task <taskId>` | Only runs of this task |
| `-n, --limit <count>` | How many runs to list (default 20, newest first) |
| `--full` | Replay without cutting long output |
| `--json` | Output as JSON |

`<run>` is a run id, a unique start of one (at least 4 characters), or a task id, which shows that task's latest run. Unlike the run record `.nativ/runs/<taskId>.json`, which the next run of the same task overwrites, every run keeps its own file.

Recording is advisory: it never stops or slows a run, and it never writes a secret. API keys, key-shaped strings, and any field named like a credential (`password`, `token`, `api_key` and so on) are masked before they reach the file. A field is cut at 20,000 characters (the start and the end are kept), a transcript stops at 5 MB with a marker (the closing event is always written), and nativ keeps the newest 200 transcripts. Set `"transcripts": false` in `.nativ/config.json` to turn it off.

#### `nativ job`

Background check jobs. A job is stored under the nativ state folder with its status, commit, task and log. `status` and `list` report a job whose process has stopped, or whose heartbeat is older than 60 seconds, as `lost`, never as running.

```bash
nativ job status <id> [--json]
nativ job wait <id> [--timeout <seconds>] [--json]
nativ job list [--json]
```

`job wait` exits 0 when the job passed, 1 when it failed or was lost, and 2 when it is still running at the timeout. A timeout does not stop the job. `job run <id>` is internal: it is the process a detached start runs.

#### `nativ test timings`

Shows when and on which commit the last full test run happened, its mode and job count, the total time, the estimated share spent starting runners, and the slowest suites (15 by default).

```bash
nativ test timings [targetDir] [--json] [--top <n>]
```

The full runner writes this record after each `npm test`. Wall time of a parallel run is shown next to the last serial run's time when both are recorded.

#### Test runner

`npm test` runs the suites in a bounded parallel pool. Suites that cannot share the machine (for example those that use a fixed port or the real state folder) run one at a time after the pool, from an explicit list in `tests/helpers/suite-plan.mjs`. Each suite's output is printed whole when it ends. By default the pool size is the CPU count minus one, limited by total memory (about 1.5 GB per suite after 2 GB is reserved), and kept between 1 and 8.

```bash
npm test -- --jobs 4      # set the pool size
npm test -- --serial      # run one suite at a time, as before
npm test -- --shard 2/4   # run every 4th suite starting at the 2nd (CI splits runs this way)
```

A bad `--jobs` or `--shard` value fails with a message that names the flag. A shard that selects
no suites also fails. The summary lines and exit codes are unchanged.

#### `nativ release classify`

Sets the change kind on completed and archived tasks, so `nativ release plan` can count them. Every id must be a completed task; an unknown id or a task that is not completed refuses the whole call and changes nothing. One review-digest entry is written per call, and `nativ digest undo` restores each task's previous kind.

```bash
nativ release classify <taskIds...> --change <breaking|feature|fix|internal>
```

#### `nativ test gen`

Generate API contract and database integrity tests from `.ai/api_contracts.json` and `.ai/db_schema.json`.

```bash
nativ test gen [targetDir] [options]
```

| Option | Description |
| :--- | :--- |
| `-f, --framework <name>` | `vitest` (default), `jest`, `node:test`, `pytest` or `go` |
| `-o, --output <dir>` | Output directory (default `tests/contract`) |
| `-b, --base-url <url>` | Base URL the API suites call (default `http://localhost:3000`) |
| `--dry-run` | Show what would be generated |
| `--json` | Output the result as JSON |

#### `nativ bench`

```bash
nativ bench [-s concurrency|governor|verification|telemetry|e2e|all] [-c <workers>] [-o report.json] [--json]
```

The benchmark output includes the worker's configured effort (`Effort:`, or "not measured" when none is set) and the mean judge score of judged tasks (`Judge score:`, or "not measured" when none were judged).

#### `nativ eval`

An LLM judge checks finished tasks against a rubric, and your own ratings check the judge.

```bash
nativ eval rate <taskId> <1-5> [--note <text>]
nativ eval judge [targetDir] [--rate <fraction>]
```

- `eval rate` is for you only. It refuses to run without an interactive terminal. It stores the rating and prints how the judge agrees with your ratings so far.
- `eval judge` judges a sample of finished tasks (default `--rate 0.2`) against each task's own role, using a model from a different provider or model family. If no configured model differs from the doer, the task reads "not measured"; the judge never uses the same model. Results go to the judgements file in nativ's state folder. The judge never changes whether a task completes. It prints how many tasks were judged and how many were not measured. If a usage limit or missing login ends the run early, it says so; run it again later. It never turns on paid overage.
- Agreement is shown only once there are 10 human ratings on judged tasks. Below that the judge is "uncalibrated".

#### `nativ mcp`

Run the MCP server over stdio. `setup` registers it; see [MCP server](#mcp-server).

[Back to contents](#contents)

---

## Design profiles

nativ can hold web UI work to a design profile. Pick one per web project; it is recorded in the
Design Profile section of `.ai/ui_specs.md`.

| Profile | Use for |
| :--- | :--- |
| `taste-v2` | Landing sites, portfolios, editorial pages and web redesigns |
| `taste-v1` | Web apps, SaaS screens and dashboards |

Native mobile (Flutter) and terminal UI get no profile. They follow only their own spec.

Set it with `nativ init --design taste-v2` (or `taste-v1`), or let the architect pick one during
planning. An unset profile is a spec gap: frontend workers escalate, and `nativ design check`
exits 1 until a profile is set or passed with `--profile`. An architect must pick one. Init and update install the bundle in `.ai/design/taste/`: the
LICENSE, SOURCE.md, and `v1/` and `v2/` folders, each with `SKILL.md` and a short `DIGEST.md`
that workers read first. Run `nativ design check` to scan UI files for rule violations.

Credit: the taste-skill prompts are by Leonxlnx, [github.com/Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill),
MIT License, pinned at commit `717446e`.

---

## Configuration

### `.nativ/config.json`

Written by `setup`; every key is optional.

```json
{
  "profile": "solo",
  "enforcement": "warn",
  "verifyPhases": [{ "name": "types", "run": "npx tsc --noEmit" }],
  "codeStyle": { "mode": "warn", "maxLineLength": 120, "maxCommentLines": 2 },
  "roles": {
    "worker": { "provider": "claude-cli", "model": "<model-id>", "effort": "medium" }
  },
  "providers": { "fallback": ["gemini-api"] }
}
```

`roles.<role>` holds `provider`, `model` and `effort` for each role: `architect`, `pm`, `worker`, `verifier`, `explorer`, `documenter`, `researcher` and `triage`. Use a model id from `nativ models`; `<model-id>` above is a placeholder.

| Setting | Default | Meaning |
| :--- | :--- | :--- |
| `roles.<role>.provider` | `claude-cli` | The route for the role: one of the seven route ids in [Providers](#providers) |
| `roles.<role>.model` | unset | Unset: a CLI route passes no model flag, so the CLI uses its own default. An API route fails with a "No model set" error naming `roles.<role>.model` |
| `roles.<role>.effort` | unset | `low`, `medium`, `high` or `max`. The Claude Code route (`claude-cli`) passes it on to `claude -p` for provider calls and the milestone check, and to agents started from a Claude Code chat on Claude Code 2.1.292 and later; an older Claude Code gets no effort and nativ says why. The Codex CLI, OpenAI API and Antigravity routes pass it on too. The Gemini CLI route does not |
| `routing.allowStrongerModel` | `false` | `true` lets a complex task use a higher-tier model of the same route. See [Providers](#providers) |
| `routing.auto` | `false` | `true` lets the scorecard's pick replace a role's model as `recommendedModel` in `task next`, when the provider lists it and it is not locked. See [`task next`](#nativ-task-next) |
| `providers.fallback` | none | Routes tried after a role's own route, in order. Nothing else is tried |

Older `providers` (role to route) and `models` (route to model) keys still feed `roles.*` when `roles` has no value. The milestone check, the queue check and the review run still read their route order from the older `providers` key, so set `providers.<role>` for those until they read `roles`.

| Key | Default | Meaning |
| :--- | :--- | :--- |
| `profile` | `enterprise` | Active ceremony profile: `prototype`, `solo` or `enterprise`. Used when the key is missing. See [`nativ profile`](#nativ-profile) |
| `parts` | every part on | The optional parts that are on. A missing key means all are on. See [`nativ parts`](#nativ-parts) |
| `enforcement` | `block` (`warn` in the `prototype` profile) | Role enforcement mode: `block` or `warn`. A stored `off` reads as `warn`: the check cannot be switched off. See [Guardrails](#guardrails) |
| `verifyPhases` | none | Checks run before every task's own command. See [Verification](#verification) |
| `checks.project` | none | Quick commands `task complete` runs after each task's own check. A list of command strings. See [`task complete`](#nativ-task-complete) |
| `evals.judgeEachTask` | `false` | `true` judges each completed task's diff at the milestone check. See [`nativ scorecard`](#nativ-scorecard) |
| `codeStyle.mode` | `warn` | `warn`, `block` or `off` for the line-length and comment check |
| `codeStyle.maxLineLength` | `120` | Longest allowed line |
| `codeStyle.maxCommentLines` | `2` | Longest allowed comment block |
| `codeStyle.styleDrift` | `warn` | `off`, `warn` or `block` for new code that departs from the learned style |
| `contractDrift.mode` | `warn` | `warn`, `block` or `off` for routes served but not in the API contract, and Component Map entries that do not match the code. See [Contract drift](#contract-drift) |
| `contractDrift.missingRoutes` | `warn` | `warn`, `block` or `off` for API contract routes no code serves. Checked at the milestone check only |
| `contractDrift.ignore` | none | Route patterns to leave out, as `/path` or `METHOD /path`; `*` matches anything |
| `codeStyle.configFallback` | `warn` | `off`, `warn` or `block` for reads of settings that silently fall back to empty. Opt out per line with `nativ-allow-fallback` |
| `verifyIsolation` | `none` (`clean` in solo and enterprise) | Run checks in a clean copy of the repo. See [`nativ verify`](#verification) |
| `verifyIsolationFailure` | `warn` | `warn` or `block` when a check fails in the clean copy but passes in place |
| `verifyEnv` | none | Extra environment variable names a check may read |
| `verifyLinks` | `node_modules`, `.venv`, `venv` | Files linked into the clean copy, for example dependency folders |
| `regressionCommand` | none | The test suite `nativ milestone archive` runs before archiving; `--check` sets it |
| `notify` | off | `webhook`, `command` and `events` for human notifications. See [`nativ notify test`](#nativ-notify-test) |
| `transcripts` | `true` | Set `false` to stop recording agent runs. See [`nativ runs`](#nativ-runs) |
| `queue` | defaults | Queue settings: `concurrency`, `branchPrefix`, `maxFixRounds`, `docFiles`, `regressionCommand`, `pauseBetweenMilestones`. See [docs/queue.md](queue.md#configuration) |
| `verify.timeoutMs` | none | Gate time limit in ms (1000 to 3600000) for every task without its own `--verify-timeout`. Without it, a full-suite command gets 15 minutes and other checks 2 minutes |
| `acceptance.mode` | `warn` | `warn` shows and records acceptance results. `block` fails the check of a task with an acceptance map when a required criterion is not `passed`; a task without a map is only warned about. `off` runs no acceptance checks. See [Evidence](evidence.md#strict-mode-step-by-step) |
| `acceptance.policy` | `[]` | Risk rules that raise the evidence a task needs when its target files match `files` or its `changeKind` matches. Each rule has a `name`, `files` or `changeKind`, and `require` with `kind`, `review`, `regression` or `mode`. See [Evidence](evidence.md#risk-policy) |
| `acceptance.propertyMinRuns` | `100` | The fewest generated inputs a property check may run with. A property check that passes with fewer is `missing`. Whole number from 1 to 1000000. See [Evidence](evidence.md#property-checks) |
| `journeys.drivers.web` and `journeys.drivers.api` | none | Journey driver settings: `start` (the command, with `{port}` for the port), `health` (the path to poll; `/` for web, `/health` for api) and `readyMs` (1000 to 300000, default 30000). Without `start`, web uses the `dev` script and api the `start` script. Edit `.nativ/config.json` directly; `nativ settings set` does not take these keys. See [Journeys](journeys.md#runtime-drivers) |
| `journeys.limits` | `screenshotBytes` 2097152, `recordingBytes` 10485760, `logBytes` 524288, `totalBytes` 26214400 | Size limits for journey artifacts, in bytes. A screenshot or recording over its limit is dropped, a log is cut, and an attempt keeps at most 30 files and `totalBytes`. See [Journeys](journeys.md#reading-the-results) |

### Environment variables

| Variable | Used for |
| :--- | :--- |
| `NATIV_ROLE` | Session role; `NATIV_ROLE=architect` lets a whole session write `.ai/` |
| `NATIV_AGENT_ID` | Who claims a task, so parallel agents never take the same task. Each parallel agent and each extra session on one checkout needs its own |
| `NATIV_HEADLESS_OVERRIDE` | Set to `1` or `true` to run human-only commands without an interactive terminal. `NATIV_CI_OVERRIDE` is an alias, also only `1` or `true`. An agent shell may not set it |
| `NATIV_NOTIFY_WEBHOOK`, `NATIV_NOTIFY_COMMAND` | Override the `notify` webhook or command from `.nativ/config.json` |
| `NATIV_ANTHROPIC_API_KEY` | The `claude-api` route. Read from the process environment only, not `.env`, before nativ's saved key |
| `NATIV_OPENAI_API_KEY` | The `openai-api` route. Same rule |
| `NATIV_GEMINI_API_KEY` | The `gemini-api` route. Same rule |
| `NATIV_DEV_DATABASE_URL`, `DEV_DATABASE_URL`, `DATABASE_URL` | Dev database for `nativ db`, checked in that order, read from your `.env*` files. MongoDB (`MONGODB_URI`) and Firestore variants work too, and names declared in `.env.example` are checked first |
| `NATIV_PROD_DATABASE_URL`, `PROD_DATABASE_URL`, `DATABASE_URL_PROD` | Prod database for `nativ db`, same rules |

[Back to contents](#contents)

---

## Guardrails

### Role enforcement

`nativ hook check` runs before every `Write`, `Edit`, `MultiEdit` and `NotebookEdit`. It also runs before `Bash`, `PowerShell`, `WebSearch` and `WebFetch` calls, for the credential and web guards.

| Rule | Applies to | Meaning |
| :--- | :--- | :--- |
| `out_of_scope` | Workers and the project manager | The file is not in the active task's `targetFiles` |
| `protected_path` | Everyone but the architect | Anything under `.ai/` |
| `protected_path` | Everyone, architect included | Anything under `.nativ/`: the settings decide what the gate runs and how strict the hook is |
| `secret_path` | Everyone, architect included | `.env`, `.env.*` (not `.env.example`), `.nativ/*.local.json`, `*.pem`, `*.key` |
| `claimed_file` | Workers and the project manager | The file belongs to an in-progress task another session started. See [File claims](#file-claims) |
| `worktree_escape` | An agent whose task holds a worktree | A Bash command runs outside that worktree. The reason names the `cd <worktree path>` to use. When the task is completed, the agent owns no worktree: a command that is not read-only or a nativ call is denied, wherever it runs, and the reason says a follow-up needs a new or reopened task. Best-effort, see below |

The hook sees one tool call at a time. When the task holds a worktree, `task complete` also refuses (`main_checkout_edits`) if the main checkout has uncommitted changes to the task's target files, and names the worktree path to move them to. `task complete` also checks the task's own changes: since the task started, the files it changed outside its `targetFiles`. In `block` mode it refuses, names the files, and suggests `nativ plan edit <id> --add-files`; in `warn` mode it prints the list and completes. Files under nativ's state folders and files a check command left behind (logs, coverage output) are not counted. A file already dirty before the task started counts only if the task changed it.

| Mode | Behaviour |
| :--- | :--- |
| `block` (default) | The write is denied with the reason |
| `warn` | The write goes through, the agent is told why, and the violation is logged to `.ai/telemetry.json` |
| `off` | Read as `warn`: the check cannot be switched off |

The `prototype` profile uses `warn`; the others use `block`. Limits: a worker's shell commands that edit tracked files, such as `sed -i`, are checked too, but a shell can write files in ways no check recognises, and the hook fails open, so a broken payload never stops your work.

The worktree shell guard is best-effort. For an agent whose task holds a worktree, it follows the working directory through `cd` and `pushd` (each segment of a chain, and `( )` and `{ }` groups), and `git -C <dir>`. Read-only commands on a short allow-list (such as `cat`, `ls`, `grep`, `rg`, `git status` and `git diff` without `--output`) and `nativ` calls may run anywhere. It does not parse `bash -c`, `sh -c`, `eval`, `$( )` or `env -C`. The backstop is the refusal `task complete` gives when the main checkout holds uncommitted changes to the task's target files (`main_checkout_edits`).

Two role rules hold in every mode, for Claude Code agents: a researcher's writes are denied (`role_scope`), and a documenter's writes outside doc paths are denied (`role_scope`). Only the architect may run `nativ plan edit` and `nativ escalation resolve`; the hook denies both to other agents. The hook sees a role only when the agent reports one, so this covers Claude Code agents only.

#### File claims

Two agents in different tools can work in the same checkout: Claude Code on one task, Codex or Antigravity on another. When an agent runs `nativ task start` (as a shell command or the MCP tool) and the start succeeds, the post-tool hook records which session started the task, in `.nativ/claims.json`. After that, in the main checkout:

- A session's writes are judged by its own tasks and by in-progress tasks nobody claimed.
- A write into the target files of a task another session claimed is refused as `claimed_file` (`block`), or allowed with the reason (`warn`). The agent is told to escalate instead.
- A claim stops holding when the task leaves `in_progress`, when another session starts the task again, or after 4 hours without a fresh start.
- With no claims recorded, nothing changes: any in-progress task's files may be written, as before.

`nativ task start` also warns when the task's target files overlap another in-progress task. Worktrees need none of this: a worktree is judged by its own task.

### Secret files

In every project, the hook denies agents' reads of `.env`, `.env.*` (except `.env.example`), `*.pem` and `*.key`, through the read tools and common shell readers. It also denies writes to those files outside a project. This is a hook check, not a sandbox, and it works only where the CLI runs the hook.

### Web guard

Before any scope check, the hook checks every `WebSearch` query and `WebFetch` URL, in every mode, for any agent. A call that carries project details is denied with the failed check named, and the agent is told to ask in generic terms: the library, version and error class. A denial is logged as `web_leak`; the query and URL are never logged.

| Check | Denies when |
| :--- | :--- |
| `secret` | The text holds a secret |
| `length` | A query is over 300 characters or has a line break, or a URL is over 500 characters |
| `identity` | The text holds a project name of 4 or more characters: the `package.json` name, the git remote's owner and repository, the folder name, `git config user.name` and `user.email`, or `webGuard.extraTerms` |
| `path` | The text holds an absolute path, or a tracked file or folder path from the repository |
| `host` | A URL is not `http` or `https`, or points at `localhost`, an IP address, or a `.local`, `.internal`, `.lan` or `.home` host |

It catches mechanical leaks only. It cannot catch:

- **Paraphrase.** A question that describes this project's code in other words passes. The researcher's guide and the project manager's wording carry that rule, by convention.
- **Short names.** A project or team name under 4 characters is not checked.
- **Untracked paths.** The path check reads git's tracked files, so a new file not yet committed is not matched. If git fails or times out, the check looks for each path on disk instead.

`"webGuard": "off"` in `.nativ/config.json` turns the guard off; that is your choice. `extraTerms` adds terms to check, and `allowTerms` lets a common word through.

### Credential guard

The hook checks every Bash and PowerShell command, in every mode, before the scope rules. It denies a command that reads the system credential store (for example `cmdkey /list`, `security find-generic-password` or `secret-tool lookup`), or that prints nativ's key variables (`NATIV_ANTHROPIC_API_KEY`, `NATIV_OPENAI_API_KEY`, `NATIV_GEMINI_API_KEY`, or a bare `env`, `printenv` or `set`). The reason given is "Reading the system credential store or nativ's API keys is reserved for nativ." The hook's matcher lists both tools. A project set up before this gets the new matcher from `nativ setup` or `nativ doctor --fix`; until then `nativ doctor` reports the old one as drift. It matches known commands and variable names, so a command it does not recognise is not stopped. This is a guard, not a sandbox.

### Permission rules

`setup` adds rules that Claude Code enforces even under a broad `nativ *` allow:

| Rule | Effect |
| :--- | :--- |
| Deny `nativ task unlock`, `nativ db sync`, `nativ task complete --no-verify` | Agents cannot lift their own guardrails or rewrite the schema |
| Deny `nativ learn approve`, `nativ learn reject` | Agents cannot approve their own lessons (the commands also refuse to run without a terminal) |
| Deny reading `.env*`, `*.pem`, `*.key` | Secrets stay out of agent context (the hook also checks these reads in every project; see [Secret files](#secret-files)) |
| Ask before `Edit` or `Write` under `.ai/` and `.nativ/` | Every contract or settings change needs your yes |

Studio's native runner runs headless, so the terminal-only commands refuse there too. Its editor cannot write `.ai/` or `.nativ/` (in any letter case), its shell refuses commands that name `.nativ/`, and commands that read, write or delete the credential store or print nativ's key variables. The shell check is a best-effort guard against mistakes, not a sandbox: a worker that runs `node` or other programs can still reach any file the process can. Run untrusted work in a container or VM.

### Air-gap

Credentials exist only in your `.env*` files, the system credential store and the local nativ process. nativ never sends them off your machine, except a provider key in the header of a call to that provider's official API. [SECURITY.md](../SECURITY.md) says what is and is not protected. Agents use the masked, structure-only `nativ db` commands and never read row data. Migrations and destructive changes run only against local or staging databases, and any `[DROPPED]` or `[DESTRUCTIVE]` diff goes to you.

### Human gate

Human-only commands (`task complete --no-verify`, `task start --force`, `task unlock`, `task reclaim --force`, `learn approve` and `reject`, `plan approve` and `reject`, `style decide`, `digest undo` and `digest seen`, `db sync`, `models --disconnect`) run only in an interactive terminal. `CI`, `GITHUB_ACTIONS` and `GITLAB_CI` do not open the gate. The one documented override is `NATIV_HEADLESS_OVERRIDE` set to `1` or `true`; `NATIV_CI_OVERRIDE` stays as an alias and accepts only `1` or `true`. The limit is honest: an agent with a shell could still set the override on purpose. The gate, the deny rules and the directive are layers, not a sandbox.

These actions record who did them from `git config user.name`: a lesson's `decidedBy` (shown in `learn list`), a style decision's `decidedBy` (shown in the previous-choice line of `style decide`), and an unlock entry's `by` in `.nativ/unlocks.json`. The field is optional and the email is never stored.

CI: with `.ai/` hidden (the default), CI cannot see the plan, so nativ adds no CI job. Your project's own test suite in CI is the trust anchor.

### Contract Governor

A deterministic firewall between agents and the contracts:

```
             An agent proposes a contract change
                           |
                  [ Contract Governor ]
                           |
         +-----------------+------------------+
         v                                    v
  LOW_ADDITIVE                          HIGH_DESTRUCTIVE
  new nullable columns, new tables,     dropping tables or columns,
  optional params, new response fields  changing types, dropping routes,
                                        new required params
         |                                    |
         v                                    v
  applied atomically                    rejected with a structured violation;
                                        three strikes trip the circuit breaker
                                        and log an escalation
```

[Back to contents](#contents)

---

## Files nativ manages

| Path | Written by | Contents |
| :--- | :--- | :--- |
| `AGENTS.md` | setup | The directive every agent follows |
| `CLAUDE.md`, `GEMINI.md` | setup | Pointers to `AGENTS.md` (only created when absent) |
| `.mcp.json` | setup | The `nativ` MCP server entry |
| `.claude/settings.json` | setup | Permission rules and the enforcement, orientation and activity hooks |
| `.claude/agents/` | setup | `architect`, `worker`, `verifier`, `explorer`, `researcher` and `documenter` |
| `.nativ/config.json` | setup | [Configuration](#configuration) |
| `.ai/context.md` | init | Stack scan: runtime, framework, ORM, main folders |
| `.ai/codebase_map.md` | architect, from the explorer | Map of existing code, stamped with the commit it describes |
| `.ai/db_schema.json`, `.ai/api_contracts.json`, `.ai/ui_specs.md` | architect | The contracts |
| `.ai/design/style-tile.html` | architect | The chosen visual direction |
| `.ai/master_plan.json` | `nativ task` commands | Milestones and tasks |
| `.ai/archive/<id>.json` | `nativ milestone archive` | Full copy of an archived milestone; the plan keeps a one-line summary |
| `.ai/subagents/*.md` | init, update | One guide per worker role |
| `.ai/escalation.json` | `task escalate`, triage | Escalations and how they were settled |
| `.ai/code_style.json` | `nativ style scan`, `style decide`, architect | Learned style traits, formatters, rule decisions and patterns |
| `.ai/learnings.json` | `nativ learn` | Proposed, approved and rejected lessons |
| `.ai/plan_changes.json` | `nativ plan` | Proposed, approved and rejected plan changes |
| `.nativ/unlocks.json` | `nativ task unlock` | Unlocked tasks: task id, time, reason and, when a git name exists, who unlocked |
| `.ai/telemetry.json` | nativ | Durations, costs, pass rates, role violations |
| `.nativ/runs/transcripts/<runId>.jsonl` | Studio runs | One turn-by-turn record per agent run. See [`nativ runs`](#nativ-runs) |
| `.nativ/events/events-YYYY-MM-DD-NN.jsonl` | Hooks, runner, task commands | Structure-only activity log, one segment per UTC day. Kept 14 days or 100 MB. Never shared. See [Concurrency and telemetry](#concurrency-and-telemetry) |

Files nativ wrote carry a marker, so `update` and `doctor` can tell untouched files from ones you edited.

[Back to contents](#contents)

---

## MCP server

`nativ mcp` speaks the Model Context Protocol over stdio. `setup` registers it for Claude Code; the same server works with Cursor, Claude Desktop and Antigravity.

| Tools | Purpose |
| :--- | :--- |
| `nativ_task_next`, `nativ_task_list`, `nativ_task_show`, `nativ_task_add` | Find and add work (`task_show` also reads archived tasks) |
| `nativ_milestone_archive` | Archive finished milestones after the regression suite passes. A slow suite can outlast a client's tool timeout; use the CLI for those |
| `nativ_task_start`, `nativ_task_complete`, `nativ_task_block`, `nativ_task_reclaim` | Move a task through its lifecycle (complete always runs the gatekeeper; reclaim frees stale claims) |
| `nativ_validate` | Check the `.ai/` contracts, plan and role guides; returns only problems and a verdict |
| `nativ_triage` | Self-heal: evaluate pending escalations, apply sandbox-proven safe fixes, return decision cards for the rest |
| `nativ_task_escalate`, `nativ_task_propose_patch` | Escalate a gap or propose a governed patch |
| `nativ_learn_propose` | Propose a lesson; you approve it in a terminal |
| `nativ_verify`, `nativ_status`, `nativ_bench`, `nativ_test_gen` | Verification, progress, benchmarks, test generation |
| `nativ_worktree_create`, `_list`, `_merge`, `_remove` | Task worktrees |
| `nativ_db_status`, `nativ_db_inspect`, `nativ_db_diff` | Masked, structure-only database checks |
| `nativ_contract_diff` | Routes and UI components that drifted from the API and UI contracts |
| `nativ_evidence` | The PR evidence pack for tasks or milestones, as Markdown or JSON |
| `nativ_risk` | The changed files of tasks or milestones ranked by risk, with the reasons |
| `nativ_check_instructions` | Other tools' rule files that contradict or copy `AGENTS.md` |
| `nativ_verdict` | Record the verifier's pass or fail on a task |
| `nativ_init`, `nativ_doctor` | Scaffold, and a read-only health report |

| Resources (read-only) |
| :--- |
| `nativ://context`, `nativ://master-plan`, `nativ://db-schema`, `nativ://api-contracts`, `nativ://escalation`, `nativ://code-style`, `nativ://telemetry` |

There is deliberately no MCP tool to unlock a task, approve a lesson, write a contract, sync a database schema, restore an archived milestone or run setup.

**Manual registration:**

```bash
claude mcp add nativ -- nativ mcp
```

```json
{
  "mcpServers": {
    "nativ": { "command": "npx", "args": ["-y", "@njeybe/nativ", "mcp", "/absolute/path/to/project"] }
  }
}
```

[Back to contents](#contents)

---

## Providers

nativ's own model calls (escalation triage, the milestone check, reviews and the optional stronger model for complex tasks) go through one adapter per route. Each role names its route in `roles.<role>.provider`. The per-CLI and per-API details are in [docs/provider-clis.md](provider-clis.md).

There are seven routes in four families:

| Family | Route id | What it runs | Key variable (API routes) |
| :--- | :--- | :--- | :--- |
| Claude | `claude-cli` | Claude Code CLI, your subscription sign-in | none |
| Claude | `claude-api` | Anthropic API | `NATIV_ANTHROPIC_API_KEY` |
| OpenAI | `codex-cli` | Codex CLI, your `codex login` | none |
| OpenAI | `openai-api` | OpenAI API | `NATIV_OPENAI_API_KEY` |
| Gemini | `gemini-cli` | Gemini CLI, its own sign-in | none |
| Gemini | `gemini-api` | Gemini API | `NATIV_GEMINI_API_KEY` |
| Antigravity | `antigravity-cli` | Antigravity CLI (`agy`), signed in on first run | none |

The older id `gemini` is read as `gemini-api`.

**Access.** nativ checks each route without reading any secret. For a CLI route it looks for the CLI on the PATH, then asks Claude Code, Codex CLI or Antigravity for its sign-in status, or checks that Gemini CLI's sign-in file exists without opening it. An API route checks that its key is saved or its `NATIV_*` variable is set. Each route is `connected`, `signed out`, `sign-in expired`, `not installed` or `could not be checked`. Access results are cached for 60 seconds in `.nativ/provider-state.json`.

**API keys.** nativ looks at the `NATIV_ANTHROPIC_API_KEY`, `NATIV_OPENAI_API_KEY` or `NATIV_GEMINI_API_KEY` variable first, then its own entry in the operating system's credential store. No command or Studio screen saves a key there yet, so set the `NATIV_` variable. nativ never uses the generic names such as `ANTHROPIC_API_KEY`, or keys in `.env`, to call a provider. `nativ models --disconnect <provider>` removes a saved key. `nativ models` names where a key was found and never prints the value. Your credentials never leave your machine, except a provider key sent in the header of a call to that provider's official API. Set the `NATIV_` variable in the environment that runs nativ; nativ does not read it from `.env`. [SECURITY.md](../SECURITY.md) says what is and is not protected.

**Saving a key.** Studio can save a key for `claude-api`, `openai-api` or `gemini-api`, for a person only. nativ asks the provider to list its models with the typed key first, and saves the key only when the provider accepts it. The check gives up after 20 seconds. In the new Studio, each change also needs the 6-digit code that `nativ studio` prints in its terminal (see [The new Studio](#the-new-studio)). An accepted key is saved in the system credential store and replaces the saved key, then nativ checks access again. If that check does not show `connected`, the save is undone: the previous key comes back, or the new entry is removed when there was none. The key is never returned or shown in a response or an error.

| Result | Response | What happens |
| :--- | :--- | :--- |
| Accepted | `200`, `ok: true` | The key is saved and replaces the saved key |
| Refused by the provider | `200`, `ok: false`, `KEY_REJECTED` | Nothing is saved; the saved key stays |
| Too many requests | `200`, `ok: false`, `KEY_RATE_LIMITED` | Nothing is saved; try again later |
| Provider not reachable, or no answer in 20 seconds | `200`, `ok: false`, `KEY_UNREACHABLE` | Nothing is saved; the saved key stays |
| Saved, but the access check fails | `200`, `ok: false`, `KEY_NOT_SAVED` | The save is undone and the previous key is put back. If the undo fails, the code is `KEY_RESTORE_FAILED` and the reason says the previous key may not be back |
| Connection lost, or no answer in time, after the request was sent | `200`, `ok: false`, `outcome: unknown` | Nothing is retried; the provider state is read again and the key may or may not have changed |
| Save fails for another reason | `200`, `ok: false`, `KEY_NOT_SAVED` | Nothing is saved; the saved key stays |
| Credential store unavailable | `503`, `CREDENTIAL_STORE_UNAVAILABLE` | Nothing changes; the message names the `NATIV_` variable to set instead |
| Credential store rejects the value | `400`, `VALIDATION_ERROR` | Nothing changes |
| Empty, over 512 characters, or with spaces, control or non-ASCII characters | `400`, `VALIDATION_ERROR` | Nothing is sent to the provider |
| Key already set by a `NATIV_` variable | `409`, `KEY_FROM_ENVIRONMENT` | Nothing changes; unset the variable to save here |
| Another change to the same provider is running | `409`, `KEY_CHANGE_RUNNING` | Nothing changes; try again when it ends |
| Not a person (no owner launch cookie) | `403`, `HUMAN_KEY_REQUIRED` | Nothing changes |

A `200` with `ok: false` still gives `state`, `present: false` and a `reason` in plain words. A key that is set in a `NATIV_` variable is not changed by Studio; unset the variable in the environment that runs nativ.

**Removing a key.** Only a person can remove a saved key, with Studio's disconnect action or `nativ models --disconnect <provider>`. Access is checked again afterwards. A key set by a `NATIV_` variable is refused with `KEY_FROM_ENVIRONMENT`, and a removal while a save of the same provider is running is refused with `KEY_CHANGE_RUNNING`.

**Sign-in.** Sign in with each CLI's own command: `claude auth login`, `codex login`, or run `agy` once for Antigravity. The new Studio's Providers and keys page can start these sign-ins for a person at the computer, and nativ's provider code refuses to start one without a person at a terminal. nativ never sees the sign-in tokens.

**Models.** Each route's model list comes from the provider when it offers one:

- `codex-cli` reads `codex debug models`. Entries marked hidden are left out, and each model's effort levels come from its entry.
- `claude-api` reads `GET /v1/models`; effort levels come from each model's capabilities.
- `openai-api` reads `GET /v1/models` and keeps chat models only.
- `gemini-api` lists models that can generate content, and leaves out media, embedding and similar families by name.
- `antigravity-cli` reads `agy models` and groups effort variants under their base model.
- `claude-cli` and `gemini-cli` have no list command, so their lists come from `data/model-prices.json`, with no error.

A failed API listing shows no models and the error.

Lists are cached for 24 hours in `.nativ/models-cache.json`. `nativ models --refresh` asks each provider again. A route that is not connected shows its last known models marked `(locked)`.

**Tiers and prices.** `data/model-prices.json` holds the price per million tokens for each known model and an ordered list of `tierRules`. A model's tier is its own tier if the file sets one, else the first family rule that matches its id, else unknown. To change or extend prices and tiers for one project, add `.nativ/model-prices.json`; its models and rules override the shipped ones. A model with no price has an unknown cost, shown as `price unknown`, never as `$0`.

**Stronger model.** Tiers are used only by the optional `routing.allowStrongerModel` setting (see [Configuration](#configuration)). When it is on, a complex task runs on the highest-tier unlocked model of its own route if that is higher than the role's model.

**Fallback.** Providers never switch by themselves. A role's chain is its own route, then the routes listed in `providers.fallback`, in order. Routes outside that chain are never tried. A route with no credentials, or one cooling down after a usage limit, is skipped.

**Locked models.** When a role's route has no access, `nativ models` and the role check name the role and suggest a fallback, for example a model another role already uses on a connected route. The suggestion is printed and never applied; change `roles.<role>` yourself.

A route that hits a usage limit is remembered in `.nativ/provider-state.json` and skipped until it resets. If no route is available, triage still answers from the offline rules engine. Prompts pass through secret redaction before leaving the machine.

[Back to contents](#contents)

---

## Concurrency and telemetry

- **Locks.** `.ai/master_plan.json`, `.ai/telemetry.json`, `.ai/escalation.json` and `.ai/learnings.json` use OS-level advisory locks with atomic writes and retry backoff for Windows `EBUSY`/`EPERM`. Agents in separate terminals can start, complete and add tasks without lost updates. Long verification runs outside the lock.
- **Telemetry.** `.ai/telemetry.json` records task durations, token and cost estimates, verification pass rates, circuit-breaker trips (reported with the task's own role) and the latest 200 enforcement violations (rule, mode, tool, path, task). File contents are never logged. Free text is masked for known key formats and for key values in your environment and `.env` files before it is saved. View it with `nativ status --telemetry` or in Studio.
- **Activity log.** Hooks, the runner and the task commands append one JSON line per event to `.nativ/events/events-YYYY-MM-DD-NN.jsonl`, one segment per UTC day (a new part starts at 8 MB). The log keeps 14 days or 100 MB, deleting the oldest segments first. It holds structure only: who acted, the task id, the tool name, project-relative paths, line counts, program names, durations, exit codes, token counts and model ids. It never holds file contents, command arguments, tool output, prompts, error messages or reasons. It is never shared: hidden git mode ignores all of `.nativ/`, and shared mode lists `/.nativ/events/` in the ignore block.

[Back to contents](#contents)

---

## Upgrading from 2.x

Version 3.0.0 has two breaking changes and several behaviour changes.

**Breaking: provider keys.** nativ reads only its own key names: `NATIV_ANTHROPIC_API_KEY`, `NATIV_OPENAI_API_KEY` and `NATIV_GEMINI_API_KEY`. Generic names such as `OPENAI_API_KEY` are ignored, and `nativ doctor` warns when one is set without its `NATIV_` name. Rename the variables in the environment that runs nativ.

**Breaking: legacy Gemini wrapper.** The legacy `gemini` provider wrapper and its model name were removed. Use the current ids `gemini-api` or `gemini-cli`. The older id `gemini` is still read as `gemini-api`.

**Behaviour changes:**

- Enforcement blocks by default. A prototype design profile only warns.
- `nativ init` and setup write no Claude files into the project. They print the one-time plugin install step to run inside Claude Code.
- The automatic Claude-to-Gemini fallback is gone. Routes are tried only as listed in `providers.fallback`.
- Full-suite checks and milestone archives run as background jobs (see [Tasks](#tasks) and [Studio, tests and benchmarks](#studio-tests-and-benchmarks)).

## Troubleshooting

| Symptom | Fix |
| :--- | :--- |
| Claude Code ignores the project's permissions | Open Claude Code in the folder and accept the trust dialog |
| `doctor` reports missing or out-of-date files | `nativ doctor --fix` |
| `doctor` fails on `disableAllHooks` | Remove it from `.claude/settings.json` or `.claude/settings.local.json`; enforcement is off while it is set |
| The MCP server does not connect | `nativ doctor` (it asks `claude mcp list`); check for a `nativ` server in your user scope shadowing the project's |
| The generated config points at a path on your machine | Install globally, or `nativ setup --command "npx -y @njeybe/nativ"` |
| A worker keeps editing outside its task | Switch to `"enforcement": "block"`; a genuine need is an escalation, or `nativ task unlock` |
| `task complete` fails in a phase | The output names it; run that phase's command yourself to see the error |
| Triage says no provider | Sign in to Claude Code, or set `NATIV_GEMINI_API_KEY`; the offline rules engine still answers |
| An API route reports no key, but `ANTHROPIC_API_KEY` (or another generic name) is set | Set the `NATIV_` name (`NATIV_ANTHROPIC_API_KEY`, `NATIV_OPENAI_API_KEY`, `NATIV_GEMINI_API_KEY`) in the environment that runs nativ. nativ does not read the generic names or `.env` |

[Back to contents](#contents)

---

## For maintainers

```
nativ/
  bin/cli.js               entry point (a fast path serves the hooks without loading the whole CLI)
  src/
    index.ts               command registry
    commands/              init, setup, doctor, task, verify, learn, worktree, db, triage, ...
    core/                  enforcement, verifier, learnings, harness-integrity, setup-assets, telemetry, ...
    providers/             claude-cli, gemini, registry (fallback chain and cooldown)
    governor/              contract evaluator, circuit breaker, rules, escalation store
    mcp/server.ts          MCP server
    db/                    masked env parser, introspection, schema diff
    server/                Studio dashboard
    runner/                agent supervisor (Studio dispatch)
  templates/               AGENTS.md, CLAUDE.md, GEMINI.md, claude-agents/, dot-ai/
  plugin/                  Claude Code plugin (generated by `npm run sync-plugin`)
  tests/                   regression suites (`npm test`)
```

```bash
npm install && npm run build
npm test
npm run sync-plugin      # after changing a template or the setup generator; a test fails if plugin/ is stale
npm run release-check    # the pre-release pass; add --quick to skip the full suite
```

`npm run release-check` (`scripts/release-check.mjs`) runs the build, the full suite (skipped with `--quick`), the plugin sync check, the bundle and the path check, then packs the package and installs the tarball into a temporary prefix. It runs a short session with that installed copy in a fresh git repository, with only `PATH` and a temporary `HOME`. It prints one ok or FAILED line per step, and the last 15 lines of output for a failed step, then exits 1. It removes its temporary folders and the bundle outputs when it ends.

#### `nativ dev`

Run from a clone of `@njeybe/nativ` (a folder whose `package.json` has that name and that has `bin/cli.js`). Anywhere else it refuses and changes nothing.

```bash
nativ dev link     # npm link, then point the active Claude plugin's bin/nativ.mjs at this clone
nativ dev unlink   # restore the plugin bundle from nativ.mjs.release, npm unlink -g
nativ dev status   # where the nativ command, the hooks and the MCP server run: clone, published or bundle
```

`link` keeps the plugin's original nativ program once, as a release copy beside it, and never overwrites that copy with the shim. A plugin update replaces the shim, so run `link` again. Only the project manager may run `link` and `unlink`, since they change the machine's global npm link and the Claude plugin. `status` is open to every role.

A `v*` tag publishes from `.github/workflows/release.yml` with `npm publish --provenance`. The workflow uses npm trusted publishing (OIDC), so no npm token is stored in the repository.

The Claude Code plugin installs from the `plugin-release` branch, which the release job updates after it publishes to npm. Release in this order, so the marketplace never names a version that branch does not hold yet: push the `v*` tag on the release commit, wait for the job to finish, then merge the release into `main`.

Some suites need a temp folder outside any git repository. If your home folder is a git repository and temp sits inside it, `learnings`, `verify-gatekeeper` and `clean-tree` fail; point `TEMP`, `TMP` and `TMPDIR` elsewhere when you run `npm test`.

