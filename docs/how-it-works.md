# How nativ works

## What nativ does

AI coding agents are fast, but left alone they drift. They edit files that have nothing to do with the task. They ignore the database and API design you agreed on. They say "done" while the tests still fail. They forget what was decided last session. And every tool follows its own rules.

nativ gives every agent the same three things:

- **A plan.** The work is split into small tasks. Each task lists the files it may change, how to check it and what "done" means.
- **Contracts.** Your database, API and screen designs are written down once. Agents build against them, and nativ checks that the code still matches.
- **Rules enforced by code.** Checks inside each AI tool stop an agent from writing outside its task, reading your secrets or skipping the tests. They hold even when the model forgets the rules.

You stay the product owner. Agents handle the routine work and the routine decisions, and you are asked only about what matters.

## What you get

| | |
| :--- | :--- |
| **Agents stay in scope** | An agent may change only the files its task names. Anything else is blocked, or only flagged in `warn` mode. |
| **Code follows your design** | `nativ contract diff` finds routes and screens that drifted from the contracts. |
| **"Done" means done** | A task completes only after nativ runs its checks itself. An agent cannot just say they passed. |
| **A second opinion** | A separate verifier agent reviews the work against the contracts, and it cannot edit anything. |
| **A project that remembers** | Approved lessons and settled questions travel with later tasks, so the same gap is not raised twice. |
| **Secrets stay yours** | Agents never see passwords, keys or database rows. |
| **Work you can check** | Studio, a local dashboard, shows every agent at work. A pull request can carry an evidence pack that lists the riskiest files first. |
| **Your tools, one rulebook** | Claude Code, Codex CLI, Gemini CLI, Cursor, OpenCode and Antigravity, plus any tool that reads `AGENTS.md` or uses MCP. |

## How it works

nativ splits the work between roles. Each role has one job and hands a clear result to the next.

```
┌──────────────────────────────────────┐
│  EXPLORER                            │
│  maps the existing code              │
└───────────────────┬──────────────────┘
                    │  codebase map
                    ▼
┌──────────────────────────────────────┐
│  ARCHITECT                           │  ◀── you approve each step
│  designs the contracts               │
└───────────────────┬──────────────────┘
                    │  contracts + task plan
                    ▼
┌──────────────────────────────────────┐
│  PROJECT MANAGER                     │
│  hands out one task at a time        │
└───────────────────┬──────────────────┘
                    │  one task + only its context
                    ▼
┌──────────────────────────────────────┐
│  WORKERS                             │
│  build inside the task's files       │
└───────────────────┬──────────────────┘
                    │  finished change
                    ▼
┌──────────────────────────────────────┐
│  VERIFIER                            │
│  checks the result independently     │
└──────────────────────────────────────┘
```

| Role | Its job |
| :--- | :--- |
| **Explorer** | Maps existing code: its parts, routes, data and conventions |
| **Architect** | Designs the contracts and plans the tasks. It stops for your approval after each step |
| **Project manager** | Your main chat session. It hands out one task at a time, starts the other agents and reports back to you |
| **Workers** | Build one task each, inside that task's files |
| **Verifier** | Checks finished work on its own. It cannot edit anything |
| **Researcher** | Looks things up on the web, without putting your project's names, paths or code in the search |
| **Documenter** | Updates the README, CHANGELOG and docs after a milestone passes. It cannot touch code |

Each role can run on a different model, or a different AI company. See [Models](configuration.md#models).

Hotspots and refactors sit beside this loop, not inside it. `nativ scorecard --hotspots` ranks the files that keep changing or carry findings, violations or size. A refactor for one of them waits for your approval, then runs as an ordinary task with three more checks that its behaviour, exports and baseline still hold. See [Hotspots and refactors](rules.md#hotspots).

## High Level Architecture

This section explains the parts of nativ and how one task moves through them. The diagram shows both. The terms in it, such as worktree, gate and milestone, are explained in the text below it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg">
  <img alt="Architecture: Studio, the CLI, MCP tools and the queue reach the nativ core, which keeps the state folder. AI tools reach it through hooks. One task goes from task next to the gate, then the verifier and milestone archive." src="assets/architecture-light.svg">
</picture>

### The parts

- **The CLI.** The `nativ` command. Its source is in `src/`, and the build writes the program to `dist/`. `bin/cli.js` starts it.
- **The MCP server.** MCP (Model Context Protocol) is the standard way an AI tool calls tools outside itself. nativ's MCP server offers `nativ_*` tools, such as `nativ_task_next`, so an agent can use nativ without a shell command.
- **The Claude Code plugin.** The `plugin/` folder holds the role agents (explorer, architect, worker, verifier, researcher and documenter), the skills, the commands and the hooks for Claude Code.
- **Studio.** The local web dashboard, opened with `nativ studio`. It runs on your machine.
- **The queue runner.** `nativ run --detach` works through the plan in the background, with no chat open.
- **Hooks.** A hook is a command that an AI tool runs at a set moment, such as before a file change. The Claude Code hooks are listed in `plugin/hooks/hooks.json`:

| When it runs | Command | What it does |
| :--- | :--- | :--- |
| Session starts | `nativ hook context` | Gives the session its role and rules |
| You send a message | `nativ hook inbox` | Passes on messages from you |
| Before a tool call | `nativ hook check` | Checks scope (files outside the task's target files), writes to the state folder, secret files and other guards. In `block` mode it stops the call; in `warn` mode it lets the call through with a message |
| After a tool call | `nativ hook event`, `nativ hook inbox` | Writes the event log. When an agent proposes a lesson or a plan change, it starts a review of that proposal |
| A subagent starts or stops | `nativ hook event` | Writes the event log |
| An agent stops | `nativ hook stop` | Reminds an agent that stops with work unfinished |

Codex, Cursor, Gemini CLI, Antigravity and OpenCode get the same checks through their own hook formats. OpenCode uses a plugin instead of hooks. Gemini CLI documents no setting that turns hooks on, so nativ cannot confirm they run.

- **The state folder.** The plan, the contracts and the records. By default it is outside your repository: `~/.local/share/nativ/projects/<project-id>/` on Linux (or `$XDG_DATA_HOME/nativ/projects/<project-id>/`), `~/Library/Application Support/nativ/projects/<project-id>/` on macOS, and `%LOCALAPPDATA%\nativ\projects\<project-id>\` on Windows. It holds:
  - the plan, `master_plan.json`, which lists the milestones (groups of tasks) and their tasks;
  - the contracts: `db_schema.json` for the database, `api_contracts.json` for the API and `ui_specs.md` for the screens. A contract is the agreed design that the code must match;
  - the records: plan changes, escalations (a blocker that a task sends up for a decision), lessons (short facts that later workers must follow), the review digest (a list of agent decisions, each with an undo), the event log and similar files;
  - the milestone archives: the tasks of each finished milestone move to an archive file, and the plan keeps a one-line summary;

  Older projects keep this folder as `.ai/` inside the repository. The file names are in `src/modules/state/state-names.ts`.

### How one task flows

1. The project manager, your main chat session, runs `nativ task next`. It gets one task with only the context that task needs: the parts of the contracts it uses, the style rules, the approved lessons and any earlier escalations.
2. A worker, a separate agent, makes the change in its own worktree. A worktree is a second checkout of the repository on its own branch, so its edits stay apart until they are merged.
3. The worker runs `nativ task complete`. This is the gate. It runs the task's check command, which the plan names, in a clean copy of the project: a separate checkout that holds the task's changes and new files, but none of the files that `.gitignore` excludes, such as old build output. It also runs the project's checks and the scope check. A passing task is done. After three failed attempts the task is blocked.
4. `nativ worktree merge` merges the task's branch into the branch of your main checkout and removes the worktree. Before the branch moves, it checks the combined result in a temporary checkout, so a clash between two tasks that the checks can see stops there.
5. The verifier, a read-only agent, checks the finished milestone against the contracts.
6. `nativ milestone archive` runs the full test suite, then moves the milestone's tasks to its archive file and leaves a one-line summary in the plan, so the next session starts small.

### Who decides

- An agent proposes a plan change or a lesson. A reviewer from another role reviews it.
- The review holds some items for you, such as a task that used its three attempts, text that would loosen a guardrail, or an item the reviewer marks for you. Some actions are always yours: destructive database changes, new credentials, releases, weaker guardrails, deleting state and changes to the agreed goals.
- You approve held items in Studio or in a terminal. Or you run `nativ delegate grant` to let the project manager decide held items for a set time. The grant ends by itself, and `nativ delegate revoke` ends it at once.
- Every decision goes to the review digest, a list you can read. Each decision can be undone.

### Providers and models

A provider is the company or route that runs a model. Each role has its own provider, model and effort. Effort is how much work the model spends on each answer. Set them in Studio on the **Models & providers** page, in the project's config.json (`nativ where` prints its folder), or with `nativ models set`. Only you can run that command. nativ never switches providers on its own.

### Code layers

The code in `src/` is split into five layers, L0 to L4. L0 holds the state and basic helpers. L1 holds the workflow: the plan, releases, lessons and governance. L2 holds the guards and the gate. L3 holds execution: the queue runner, the providers and the worktree merge. L4 holds the use cases that the commands call. A module imports only modules in its own layer or below it. The interfaces (the CLI, the hooks, the MCP server and Studio) sit above L4. For the full map, see [docs/architecture/modules.md](architecture/modules.md).

### Secrets stay on your machine

Credentials stay in your `.env` files, your system credential store and the local nativ process. nativ never sends them off the machine. The one exception is a provider key, which goes only in the header of a call to that provider's own API. Agents cannot read the secret files. The database tools show structure only.

For the details of every command, setting and file, see the [full reference](reference.md).

## A typical day

1. **Explore.** On existing code, the explorer maps what is already there.
2. **Design.** The architect writes the contracts and waits for your yes.
3. **Plan.** The architect adds tasks, each with its files, its checks and a "done when" list.
4. **Build.** The project manager gives each task to a worker, with only the context that task needs.
5. **Check.** When a worker finishes, nativ runs the task's checks before it marks the task done. A worker that tries to stop with its task unfinished is sent back to finish it or say why it cannot.
6. **Review.** The verifier checks the finished milestone against the contracts.
7. **Learn.** Agents propose lessons. Another agent reviews them, and you can undo any decision for 30 days.
8. **Tidy up.** `nativ milestone archive` runs the full test suite, then moves a finished milestone's tasks to an archive file and leaves a one-line summary, so the next session starts small and cheap.

## Plain words for each decision

Each request that waits for you comes with a short plain explanation, and each finished or blocked task says in one sentence what happened. You can decide without reading code.

### Requests

A plan change, a lesson or an escalation can carry an explanation. It gives the question, what a yes does, what a no does, the risk, whether the change can be undone, and advice when there is one.

- The agent that files the request writes the explanation. nativ checks it first. A failed check files nothing, and the message names each field to fix.
- A request filed with no explanation is still filed. You see "no plain explanation yet" until one is saved.
- A request held for you gets its explanation from the reviewer. If the reviewer cannot write a valid one, the request stays held and no explanation is saved.
- `nativ explain` shows the saved explanation of a request. When none is saved, it writes one with the architect's model. It decides nothing.

### Checks and replacements

- The check looks at length and wording. It refuses code words, ids, file names, command flags and internal terms such as "worktree" or "schema". The question must end with a question mark, and the two choices must be different action names.
- An explanation belongs to one version of its request. When the request changes, the saved explanation is out of date and is not shown. The next `nativ explain` writes a new one.
- Writing an explanation asks the model for an answer that passes the check, up to two times. Then one more call may improve it, and the improved version is used only if it also passes the check. A saved explanation replaces the older one for the same request.
- `nativ explain <kind> <id> --again` writes a simpler version from the one you see now.

### Outcomes

Tasks and milestones can carry plain text about the result. The same check applies, and a refused text changes nothing:

- what the customer or the business gets, when a task is added (`--outcome`);
- the date the team gave (`--expected`). nativ never computes a date;
- one sentence on what was achieved, when a task completes (`--result`);
- one sentence on what is not working yet, when a task is blocked (`--problem`).

### The business report

`nativ scorecard --report this-week` (or `last-week`, or `milestone` with `--milestone <id>`) prints a short report from stored records: results, quality, cost, open risks and what is missing. It makes no model call. Anything nativ cannot know is listed under "What is missing" and is not guessed. See [the report](reference.md#nativ-scorecard).

## Works with your tools

nativ adds its checks to each AI tool it finds, and the same rules run in all of them.

| Tool | How nativ connects |
| :--- | :--- |
| **Claude Code** | The plugin: checks before each change, a check when an agent stops with work still open, the role agents, the MCP tools and the project manager's playbook |
| **Codex CLI** | Hooks: checks before each change, a briefing at the start and your messages between steps |
| **Gemini CLI** | The same hooks. Gemini documents no setting that turns hooks on, so nativ cannot confirm they run |
| **Cursor** | Hooks: checks before each change and before each file read, a briefing and your messages |
| **OpenCode** | A small plugin that sends each tool call through nativ's checks |
| **Antigravity** | Hooks: checks before each change, a briefing and your messages |
| **Any other tool** | The rulebook in `AGENTS.md` and nativ's MCP tools. nativ still runs each task's checks before the task can complete |

Keep rule files for other tools too, such as Cursor rules or Copilot instructions? `nativ check instructions` shows where they contradict nativ's rulebook or have drifted from it.
