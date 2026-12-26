# Modules

nativ's code is grouped into modules. This page says what a module is, which modules exist and
the rules between them. The source of truth is `docs/architecture/module-map.json`. This page
explains it and does not copy it; when the two differ, the map is right.

## What a module is

A module is a named group of source files with one job. The map lists, for each module:

- the files it owns, as paths and globs, and what it may import (`mayImport`),
- its entry file (`entry`).

Its layer (L0 to L4) and its part (core or an optional part, see below) are facts the general
format does not hold. They live in `docs/architecture/module-facts.json`, with the group kinds,
the state and undo owners, and the layer names. The test reads that file itself.

## The map format

The map follows the general module format: `version` 1, `layout` `modular-monolith`, and a
`modules` object. The checker is `checkModuleMap` in `src/core/rules/module-map.ts`, and it refuses
any key it does not know. `module-facts.json` is kept apart for that reason, not merged into the
map. The rules engine's `modules` check reads the same map, and `tests/test-module-boundaries.mjs`
runs that engine over `src`.

Interfaces and tools are listed in `modules` too, with `mayImport` set to `"*"` and no entry. Their
kind (`interface` or `tool`) is in `module-facts.json`. A module cycle is a loop of real modules
only: a loop through an interface or a tool is reported as an interface edge, not as a cycle.

Every tracked TypeScript file under `src` has exactly one owner: a module, an interface group or
a tool.

Modules are logical first. No file moves because of the map. Each module is meant to get a small
entry file at src/modules/<name>/index.ts that re-exports the files it owns. Other code imports
through that entry. Those entry files are not part of the map. Each module has one.

## The modules

| Module | Layer | Part | What it holds |
| :--- | :--- | :--- | :--- |
| state | L0 | core | locks, root resolution, doc paths, redaction, the scanner |
| settings | L0 | core | config, profiles, model routing, prices |
| studio-api | L0 | studio | the versioned Studio API contract: schemas, change rules and the compatibility check. Imports only `zod` |
| db | L0 | db | database inspection and diff |
| release | L1 | core | version handling |
| plan | L1 | core | plan status, edits, plan changes, task claims, milestone archive |
| learning | L1 | core | lessons |
| insights | L1 | core | activity, scorecard, telemetry; golden evals as an optional part |
| governance | L1 | core | decider, review digest, architect edits, inbox, attention, governor store and types |
| setup | L1 | core | setup and the assets it writes |
| guards | L2 | core | enforcement, credential and web guards, identity, hooks logic |
| gate | L2 | core | verifier, checks, attempts, human gate, circuit breaker, test integrity |
| contracts | L2 | contracts | governor, spec slices, design rules, code style, test generator |
| execution | L3 | queue | runner, providers, worktree merge, notify, stop flag |
| app | L4 | core | use cases for tasks, escalations, plan edits, milestones, reviews, status, learning, findings |
| studio | L4 | studio | server helpers the Studio routes use |

The layers are: L0 state and leaves, L1 workflow model, L2 guards, L3 execution, L4 use cases.

## Interfaces and tools

Interfaces sit above L4. They are the CLI, the hook commands, the MCP server and the Studio
routes and UI. They call modules and hold no state rules of their own. A tool, such as the
benchmark, is outside the layers and may use any module.

An interface may import any module. Interface-to-interface imports are not module cycles. The
map lists the two that exist today (CLI to MCP, CLI to Studio routes) and reports them
separately.

## The layer rule

A module may import only modules named for it in the map's allowed edges, and those are always
modules in a lower layer or the same layer. Imports never go upward. The edge table has no
cycles. Core modules never import optional parts.

## State names and the resolver

The state module, `src/modules/state/`, holds two files. `src/modules/state/state-names.ts` is the
one catalogue of state file and folder names, with each name's kind and folder. It also holds the
legacy folder names (`.ai`, `.nativ`, `.worktrees`). `src/modules/state/state-paths.ts` is the one resolver: it turns a
project root into the state paths and says whether a given path is a state file. Nothing else
spells out a state path in `src`.

A task worktree resolves to the main project root, so every worktree reads and writes the same
state. The resolver returns the legacy layout only.

## One writer per state file

Each state file has one owning module, and only that module writes it. The map lists the
owners. For example, the plan module owns the master plan file and the plan changes file, the
governance module owns escalations and the review digest, and the contracts module owns the
database schema, API contracts and code style files. Other modules ask the owner to make a
change.

The writers are `src/modules/plan/plan-store.ts` (the master plan),
`src/modules/governance/escalation-store.ts` (escalations) and `src/modules/settings/settings-write.ts`
(the project config).

The single-writer baseline only shrinks, with one exception: a write that already existed in a file and first shows up because its path now comes from `statePath` may be added, listed in the task report, until the name gets its owner.

### How the last writers reach their owner

These rules close the single-writer baseline and the state-path lint over all of `src`.

- **No exemption category.** Seeding a new project, refreshing it with `nativ update` and the
  benchmark sandbox all write through the owners. An owner takes a project root, and a sandbox
  is just another root, so the owners serve it unchanged. The test has no seed or sandbox list.
- **Readers ask the owner too.** A file that only reads a state file reads it through the
  owner's read function (`readPlan` in the plan store, `readProjectConfig` in settings), not
  through `statePath`. The test cannot tell a read from a write in the same file, so this keeps
  it exact.
- **Owners of the contracts.** `src/governor/patch-applier.ts` is the only writer of the
  database schema and API contracts, with seed, replace and restore operations next to patch
  apply. Self-healing, the test generator, the Studio database routes and review undo use them.
- **Project seed.** A new `src/core/setup/project-seed.ts` in the setup module is the only
  writer of the UI specs, the subagent guides, the taste folder and the context template. Init
  and update call it, the plan store's seed and the contract seed.
- **Lessons, style and plan changes.** `src/core/learnings.ts`, `src/core/style/style-store.ts`
  and `src/core/plan-changes.ts` gain the decide and undo operations that review and review undo
  need; review no longer edits those files itself.
- **Provider state.** `src/providers/access.ts` is the only writer of the provider state file;
  the cooldown in the registry goes through it under one lock.
- **Settings.** `writeSettings` writes through `mutateProjectConfig`, and setup writes the
  config file through it as well.
- **Folder names.** The legacy folder names (`.ai`, `.nativ`, `.worktrees`) are constants in the
  state catalogue. The root resolver, the gitignore block and the native tools build their paths
  and patterns from them. The allow marker stays only for user-facing text.
- **One-writer names.** A name with exactly one writer gets that file as its owner in the test,
  as the baseline rule above allows.
- **Text is not a reference.** The single-writer test, like the lint, ignores quoted text with
  spaces, so an error message that names a file does not count as a write.

Undo works the same way. Each kind of undoable change (lesson, plan change, style, escalation,
task add) has an owner module, and undo goes through that owner. It does not edit the file
directly.

### Undo for style and contract records registers itself

Review undo lives in governance, which is core. Style decisions and contract values belong to
the contracts module, an optional part that already depends on governance. Calling the style
store or the patch applier from undo would be a core-to-optional import and a cycle. So the
dependency is turned around:

- `src/core/review/undo.ts` keeps a small registry: `registerUndoer(kind, fn)`. It handles
  lesson, plan change, escalation and task add itself. It looks up `style`, and a `contract`
  restore for an escalation that self-healing patched, in the registry.
- A new `src/governor/undo-handlers.ts` in contracts exports `registerContractUndo()`, which
  registers `style` (the style store's `undoStyle`) and `contract` (a path restore in the
  patch applier, with the same drift refusal as today). Calling it twice is harmless.
- The CLI's `run()` in `src/index.ts` calls it once at start. Studio starts only through the
  CLI, so one call covers the review command, the digest routes and the bulk routes.
- With no handler registered, undo refuses with `UNDO_UNAVAILABLE` and says the contracts part
  is needed. That entry cannot exist without the contracts part, so nothing is silently skipped.

Two other ways were rejected. A kind lookup from the dispatcher into contracts is the same
forbidden edge. Moving undo above contracts makes digest undo optional and pulls bulk review
with it. The cost: `tests/test-review-undo.mjs` gains one setup line that calls
`registerContractUndo()`. Its assertions stay the same, but it is an exception to the phase rule.

## Core and optional parts

Each module has a part. Core is always present. The optional parts (contracts, db, studio, queue,
roles, review, design, style and evals) can be left out of a project with `nativ parts`, which
keeps the list in `.nativ/config.json`. Inside a module, optional parts mark globs that can be left
out, such as golden evals in insights and design rules and style in contracts. Core code must not
depend on an optional part.

### Style: the drift check is core, recording style is optional

The gate reports style drift when a task completes, and the gate is core. So the code that
checks drift, and everything it reads, belongs to the guards module, not to the style part of
contracts. These files move to guards (they stay in `src/core/style/`):

- `src/core/style/style-drift.ts` (the drift check), `src/core/style/aggregate.ts`,
  `src/core/style/measure-js.ts`, `src/core/style/measure-python.ts`,
  `src/core/style/style-git.ts`, `src/core/style/style-types.ts`,
- a new `src/core/style/style-read.ts` holding the read side of `.ai/code_style.json`:
  `codeStylePath`, `validateCodeStyle`, `loadCodeStyle` and `langOf`.

The style part of contracts keeps what records and decides style: scanning, conflicts,
formatters, sources, the style slice, and `src/core/style/style-store.ts`, which stays the only
writer of `.ai/code_style.json`. It re-exports the read functions so its callers do not change, and it
reaches the moved files through the guards entry file. Without `.ai/code_style.json` the drift
check finds nothing, so an install without the style part loses nothing.

Two other ways were rejected. Passing the drift check in from the runner needs a test change,
which the phase rule forbids, and makes the gate depend on contracts. A registration hook leaves
drift silently off when nothing registers it.

## Allowed edges

Each row is a module and the modules it may import. This table is copied from the map. The JSON
file stays the source of truth; if the two differ, the JSON is right.

| Module | May import |
| :--- | :--- |
| state | none |
| settings | state |
| db | state |
| release | state |
| plan | state, settings |
| learning | state, settings |
| insights | state, settings, plan |
| governance | state, settings, plan, learning, insights |
| setup | state, settings, release |
| guards | state, settings, plan, governance, insights |
| gate | state, settings, plan, governance, insights, guards |
| contracts | state, settings, plan, governance, insights, guards |
| app | state, settings, release, plan, learning, insights, governance, setup, guards, gate |
| execution | state, settings, plan, learning, insights, governance, setup, guards, gate, contracts |
| studio | state, settings, db, release, plan, learning, insights, governance, setup, guards, gate, contracts, execution |

## App use cases

A use case in `src/app` returns data (ok, refused or failed, with a reason) and never prints or exits;
the CLI, MCP and Studio format it. App never imports contracts or execution. A check that lives in
an optional part, such as the plan check or the queue check, is a required argument with no
default: `startTask(input, { planCheck, queueOwnsLoop })`, `addTask(input, { planCheck })`. An
interface without the part passes `() => null` or `() => false`.

## Shared-output rule

Every action that both the CLI and the MCP server expose follows these five points:

1. A core action becomes a use case in `src/app` that returns data. It never prints and never sets
   `process.exitCode`.
2. An action wholly inside one optional part (db, queue/execution, contracts) moves into that
   part's module files and is exported from its entry. Interfaces call the entry.
3. A diagnostic or setup action that spans several parts (doctor, validate, init, bench) is a
   tool. Its file lives under `src/tools/`, in a tool group of the map.
4. Output stays byte-identical. JSON tools print `JSON.stringify` of exactly the object the
   `--json` output prints today. Text tools use one pure renderer (result to string lines), placed
   next to the action and called by both the CLI command and the MCP tool. Refusals keep today's
   text and exit code.
5. The CLI command keeps its `runX` export as a thin parse, call and print wrapper, so old import
   paths keep working. A check inside a core action that belongs to an optional part enters as a
   required argument.

The MCP server registers its tools group by group (`src/mcp/tools-task.ts`, `src/mcp/tools-plan.ts`,
`src/mcp/tools-project.ts`, `src/mcp/tools-parts.ts`, `src/mcp/tools-worktree.ts`), so the order of
the MCP tool list can differ from older versions. The set of tools, their names, schemas and output do not change.

## How interfaces call modules

The CLI, hooks, MCP server and Studio routes call a module through its entry file. They do not
reach into its internal files or write its state files themselves. A command that needs a
change in plan state calls the plan module. This keeps one behavior behind each action, whatever
the surface that asked for it.

## What the test enforces

The module map test reads the map and checks that:

- the module names and layers are the expected ones,
- every tracked src file has exactly one owner,
- allowed edges use known names, point only downward, and form no cycle,
- core modules do not list optional parts as dependencies,
- each state file and undo kind has the single owner the map names.

The test checks the map and the file ownership. `tests/test-module-boundaries.mjs` also runs the
general module engine over the import statements in the source. It fails on deep imports, forbidden
edges and module cycles that are not in `docs/architecture/boundary-baseline.json`. One import can
break two rules, a forbidden edge and an entry skipped, and both are reported. A core-to-optional
import fails with no baseline escape. Interface-to-interface edges are counted and printed apart.

## Owner decisions of 2026-12-06

- The architecture comes before the new features.
- nativ is built as a modular monolith.
- The layer stack and the dependency test are approved.
- Design rules win: contracts and UI specs override task text.
- The Studio and autonomous-office work is postponed until the architecture phases are done.

## Phase rule

The architecture phases do not change behaviour. Each phase closes with the full test suite
green and no existing test changed; only new tests may be added.

## Roles, commands and page records

- `src/core/roles.ts` is the one role table. Guards, settings, providers, setup and the Studio
  Models page read it. A test fails when a second role list appears.
- Every CLI command and MCP-only tool is built from a command record in `src/commands/registry/`.
- `src/modules/state/command-policy.ts` is the one command policy. It drives the human-only deny
  rules, the MCP tool list and the palette.
- The Studio sidebar and its old-link redirects come from page records.

## How the gate is protected during this work

The global nativ is a frozen install of the development build, taken before the refactor
started. The owner chose this over the last published release, which lacks commands the plan
uses. Because it is frozen, refactoring the working copy cannot break the gate that checks the
work. The link from the global nativ to the working copy comes back after the parts work is done.

## Blueprint questions

Settled:

- A plan check may refuse to start a task, with an override only a person can use.
- The hook may block shell edits to source files.

Still open, and not needed for the architecture phases:

- the target user,
- the main surface,
- which launchers are first class,
- the number of profiles.
