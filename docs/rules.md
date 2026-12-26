# Project rules

Start with one warning. Review existing violations, accept the ones you need to keep, then block new ones.
For in-tree state, the owner manages rules in `.nativ/config.json`. For external state, run
`nativ check rules` before enabling any rules to see the actual config path.
Projects without a rules list keep their existing checks.

## Keep database access in models

Merge this field into the project config, preserving any existing rules.

```json
{
  "rules": [{
    "id": "NATIV-ARCH-001",
    "check": "imports",
    "mode": "warn",
    "files": ["src/**"],
    "except": ["src/models/**"],
    "forbid": ["pg"],
    "reason": "Models own database connections.",
    "fix": "Call the user model or move the query into it."
  }]
}
```

Run `nativ check rules` from the checkout. A direct import such as `import { Pool } from "pg"` in
*src/services/user.ts* triggers NATIV-ARCH-001. Move the pool and query into the user model.
If the model exports findUser, the service can delegate the lookup.

```ts
import { findUser } from "../models/user.js";

export function loadProfile(id: string) {
  return findUser(id);
}
```

Review the remaining warnings. If a legacy service needs time to migrate, limit the review to that file.

```sh
nativ check rules --rule NATIV-ARCH-001 --files src/services/legacy.ts
nativ check rules --rule NATIV-ARCH-001 --files src/services/legacy.ts --accept \
  --reason "Move legacy lookups during the billing rewrite"
```

Only the owner at a terminal can confirm. Confirmation accepts **all open findings in the selection**
and removes its stale entries. Decline if anything needs fixing first. The baseline records who accepted
each finding, when and any reason. Each entry covers one occurrence for that rule, file and target.
Moving a line preserves acceptance. A second import in the same file needs its own review.

Change the mode to `block` and run `nativ check rules` again. Open blocking findings give exit code 1.
Task verification checks target files, even when the task skips its command. The queue checks the whole
milestone branch after integration. Use `off` to pause a rule. After removing legacy code, review stale
entries with `nativ check rules --rule NATIV-ARCH-001 --accept` to retire those exceptions.

## Module map

A module map names a project's modules and says which modules each one may import. Two rules read it:
`modules` checks imports between modules, and `exports` checks what a module's entry files export.
Without a map nothing changes: both rules report no finding, and `nativ check rules` prints a note that
the rule checks nothing because the project has no module map.

### Print a first map

```sh
nativ plan suggest-modules
```

This prints a map as JSON and writes nothing, so anyone may run it. A project with workspaces, declared
in package.json or in pnpm-workspace.yaml, gets the `monorepo` layout with one module per workspace
package. Any other project gets `modular-monolith`, with one module per folder directly under src, app or lib
(or under the root when none of them exists) that has script files. A module's entry is its index
file when one exists. Its `mayImport` lists what the code imports today, so the suggestion copies any
import that should not exist. For a monolith, nativ says so on stderr. Remove those imports before you save
the map.

### Write the map as the owner

Only the owner writes the map, in a terminal:

```sh
nativ plan modules module-map.json
```

nativ checks the file, prints the modules added, removed and changed, and every loosening, then asks
`Write this module map? [y/N]`. An invalid map is refused with each problem named. `-y` skips the question,
and `--json` prints the change after the map is written. The map is saved as `.ai/module_map.json` in the
project's state folder. An agent, or any run without a terminal, is refused.

### A first map for the shop example

In the shop example from issue #90, routes call services, services call models, and only the models use
the `pg` driver:

```json
{
  "version": 1,
  "layout": "modular-monolith",
  "modules": {
    "routes": { "owns": ["src/routes/**"], "mayImport": ["services"] },
    "services": { "owns": ["src/services/**"], "mayImport": ["models"] },
    "models": {
      "owns": ["src/models/**"],
      "entry": ["src/models/index.ts"],
      "exports": ["findUser", "saveUser"],
      "mayImport": []
    }
  },
  "packages": { "pg": ["models"] }
}
```

Services import models through *src/models/index.ts*, not through a file inside the folder, such as
*src/models/user.ts*. With this map, a route that imports a model is reported as `module routes may not import module models`, and a service that imports `pg` is reported as `module services may not import pg`.

Turn on the two rules in the config. Each covers the code, and each starts in `warn` mode:

```json
{
  "rules": [
    {
      "id": "SHOP-MOD-001",
      "check": "modules",
      "mode": "warn",
      "files": ["src/**"],
      "reason": "Modules import only the modules their map lists, through their entry files.",
      "fix": "Import through the module's entry, or ask the owner to change the module map."
    },
    {
      "id": "SHOP-EXP-001",
      "check": "exports",
      "mode": "warn",
      "files": ["src/**"],
      "reason": "A module's entry exports only the names its map declares.",
      "fix": "Remove the export, or ask the owner to declare it in the module map."
    }
  ]
}
```

Every file a `modules` rule covers must belong to exactly one module. A file no module owns is reported as
`no module owns this file`, and a file two modules own as `modules a and b both own this file`. Map the
folders that the rule covers, or narrow `files`.

### Accept today's violations, then block

Run `nativ check rules` and review the findings. Accept the ones you keep, for one rule at a time:

```sh
nativ check rules --rule SHOP-MOD-001 --accept --reason "Move the legacy lookups during the billing rewrite"
```

Only the owner at a terminal can accept. The baseline works as for every project rule: each entry covers one
occurrence, and a new violation is reported even in a file that already has accepted ones. When the
violations are gone, change `mode` to `block` and run `nativ check rules` again. Open blocking findings
give exit code 1.

### A monorepo example

In a monorepo, each workspace package is a module, named after the package without its scope: `@shop/db`
becomes `shop-db`. Point the rules at `packages/**`.

```json
{
  "version": 1,
  "layout": "monorepo",
  "modules": {
    "shop-api": { "owns": ["packages/api/**"], "entry": ["packages/api/src/index.ts"], "mayImport": ["shop-db"] },
    "shop-db": { "owns": ["packages/db/**"], "entry": ["packages/db/src/index.ts"], "mayImport": [] }
  },
  "packages": { "pg": ["shop-db"] }
}
```

The full format of the map and the rules for both checks are in
[the project rules design](architecture/project-rules.md#module-map).

## Hotspots

A hotspot is a source file that keeps coming up: completed tasks keep changing it, findings land in it,
it carries baselined violations, or it is longer than the 300-line file limit. `nativ scorecard --hotspots`
lists them.

```sh
nativ scorecard --hotspots
nativ scorecard --hotspots --since 2026-12-01
nativ scorecard --hotspots --json
```

The text report groups hotspots by module. Without a module map, every file is listed under `no module`.
Each hotspot shows its score and the facts behind it. Example output:

```text
HOTSPOT  services  src/services/order.ts   score 0.82
  14 task changes · 6 findings · 3 baselined NATIV-ARCH-001 · 480 lines (limit 300)
  Suggested: nativ plan propose --refactor src/services/order.ts
```

The score runs from 0 to 1. Four parts make it up. Each part is scaled from 0 to 1, then weighted:

| Part | Weight | What counts | Full at |
| :--- | :--- | :--- | :--- |
| Task changes | 0.35 | Completed tasks that changed the file in the period | 12 tasks |
| Findings | 0.30 | Findings on the file: 3 per high, 2 per medium and 1 per low. Findings answered as declined do not count | 12 points |
| Baselined violations | 0.20 | Entries in the rule baseline for the file, all rules together | 5 entries |
| Size | 0.15 | Lines over the 300-line limit | 300 lines over |

A file is a hotspot when its score is 0.40 or more and at least two of the four parts are above zero.
The score is rounded to two decimals. The same history and findings always give the same order, and ties
sort by path.

The period is the 30 days before now, or the days from the `--since` date on. The date must be a real day
in YYYY-MM-DD form. Task changes and findings count inside the period. Baselined violations and line counts
are as they are now.

The report does not know:

- Why a file changes, or whether its code is good. Churn, findings and size point at where to look. They
  are not a verdict on the code.
- Changes that no task recorded. A task's changes come from its completion record. When that record has
  none, nativ reads the git commits whose message names the task id. Other commits are not counted.
- Findings nativ did not record. Only findings in the activity log count.
- Tests, spec files, generated files, build output, docs, JSON, YAML and other non-code files. Deleted
  files are left out.

## Refactor a hotspot

A refactor task changes how a hotspot is written and leaves what it does alone. nativ never starts one by
itself. You approve each proposal first.

**1. File the proposal** for a file from the report:

```sh
nativ plan propose --refactor src/services/order.ts --reason "Split pricing out of the order flow"
```

`--files` adds more target files, comma-separated. `--verify` sets the task's check. Without it, the check
is `npm test` when `package.json` has a real `test` script. `--reason` can be left out. Then the hotspot's
numbers are the reason.

nativ refuses the proposal when the file does not exist, when it is not a hotspot in the last 30 days, when
there is no check command, or when an open proposal already names the file. Nothing is added to the plan
at this point.

**2. Decide.** `nativ plan list --status proposed` shows the proposal. You approve it with
`nativ plan approve <id>` or reject it with `nativ plan reject <id>`, both in your terminal. Another agent
may review it first and hold it for you. Approval adds one pending task to the active milestone, with the
next free task id. Its title starts with "Refactor", its target files are the file and any extra files, its
change kind is `internal`, and its check is the one above. It also records the file and module as its
`refactor` field.

**3. What the task must keep.** The task's acceptance criteria say it: the same tests pass, the same public
exports stay, and no new baseline entries are added. The checks below enforce these when the task completes.

**4. Complete.** The worker changes only the task's files and runs `nativ task complete`. After the task's
own check passes, three refactor checks run. Each finding blocks completion and counts as a failed attempt,
so the usual three attempts apply. A task without a `refactor` field runs no extra check.

| Finding | What it means | How to fix it |
| :--- | :--- | :--- |
| NATIV-REFACTOR-001 (behaviour) | A test that passed at the start commit is missing, failing or skipped now. The finding names the test. An acceptance criterion that is not passed, or has stale evidence, is also a finding | Restore the behaviour the test checks. Change the test only when the behaviour change is meant |
| NATIV-REFACTOR-002 (exports) | A name the module exported at the start is gone, or a new name is not declared in the module map | Keep the export. If the new name is meant, the owner declares it in the module's `exports` list, as in the module map section above |
| NATIV-REFACTOR-003 (baseline) | The rule check finds a new violation in the changed files, a baseline entry was added during the task, or the file had baselined violations at the start and this task fixed none | Fix the violation in the code instead of accepting it. Fix at least one baselined violation, so its entry goes stale |

The behaviour check runs the task's check on a clean copy of the commit the task started on, and reads the
test names from its TAP or JUnit output. When that output has no test list, or the start commit's check
fails, nativ compares exit codes only and the output says so. Then a finding means the check passed at the
start and fails now. With a module map, exports come from the module's entry files. Without one, they come
from the task's own script files.

**5. The baseline shrinks by itself.** When a task completes in the main checkout, or its worktree is merged
with `nativ worktree merge <taskId>`, nativ removes the baseline entries of the task's files that no longer
match a violation. It prints one line, such as `Rule baseline: 3 entries fixed and removed (NATIV-ARCH-001)`.
It never adds an entry, and a failure prints one line without failing the task or the merge. A task that
completes inside its worktree does not change the shared baseline, so the shrink happens at the merge.
Adding entries still needs `nativ check rules --accept` in a terminal.

## Propose a rule from a lesson

For a recurring mistake, supply inline JSON or a file path to the lesson command. This shell example
flags a specific error handler that hides failures.

```sh
nativ learn propose "Keep failed lookups visible" --rule '{
  "rule": {
    "id": "TEAM-ERROR-001",
    "check": "code",
    "mode": "warn",
    "files": ["src/**"],
    "forbid": [".catch(() => [])"],
    "reason": "An empty list looks like a successful lookup.",
    "fix": "Propagate the failure to the caller."
  },
  "examples": {
    "pass": {"src/users.ts": "export const result = lookup()"},
    "fail": {"src/users.ts": "export const result = lookup().catch(() => [])"}
  }
}'
nativ learn list --status proposed
```

Each side takes one to five files of up to 2,000 characters each. The passing set must have zero findings
and the failing set must have at least one. Only the owner can activate the rule. Use the returned lesson
ID in a terminal, for example `nativ learn approve learn-01`. Approval adds the rule to the config.
Rejection leaves the config unchanged.

The lesson miner can also propose rules from recurring findings. Equivalent proposals share evidence.
Active rules and rules rejected within 90 days are skipped. Automated review holds rule proposals for
the owner.

## Which instructions can nativ check?

This inventory maps AGENTS.md to shipped IDs and optional project checks. Shipped checks keep their
own settings. The rules command reports the project's list.

| Instruction | Automated coverage | Review still needed |
| --- | --- | --- |
| Short lines and comments | NATIV-SHAPE-001 and NATIV-SHAPE-002 | Clarity, useful comments, function and file size |
| Follow local style | NATIV-STYLE-001 and the project formatter | Naming, simple control flow, equivalent branches |
| Required settings fail loudly | NATIV-CONFIG-001 flags empty fallbacks | Required variables, error messages and justified exceptions |
| Handle errors locally | `code` matches configured token sequences | Other ways to swallow failures |
| Use models or the ORM | `imports` limits drivers, `raw-sql` flags SQL literals, `code` can forbid `db.connect()` | Computed queries and indirect access |
| Follow the approved database schema | `db-tables` checks SQL table names against db_schema.json | Columns, types and migrations |
| Follow the approved API | NATIV-API-001 flags undocumented routes and NATIV-API-002 missing routes against api_contracts.json | Request and response semantics |
| Follow the UI map | NATIV-UI-001 checks files and NATIV-UI-002 component definitions | Purity, reuse and one component per file |
| Use approved tokens | `design-tokens` checks raw colors and color declarations against ui_specs.md | Spacing, typography and visual intent |
| Keep tests isolated | `code` can flag known invocations | Verify tracked inputs and indirect CLI launches |

## Coverage and limits

- Use relative files, folders or globs. Import rules support a forbid list or an allow list and can
  exempt type-only imports. The optional `cycles` check follows static runtime imports within scope.
- Script checks read JavaScript, TypeScript, JSX, TSX and Vue or Svelte script blocks. Computed imports,
  CommonJS re-export chains and bundler-only aliases can escape detection. Files over 512 KiB are skipped.
- Color checks also read CSS, SCSS, Less, HTML, Vue and Svelte. Put approved CSS custom property declarations
  under the Design Tokens level-two heading. Even an approved color used literally should reference its token.
  Missing usable tables or tokens produce a report note and skip the corresponding check.
- SQL checks redact recognized secrets before keeping up to 200 characters of SQL for baseline matching.
  Raw SQL messages show up to 60 characters. Other literal values may remain visible. Keep sensitive
  data out of queries and examples.
- For other languages or deeper analysis, use [check packs](check-packs.md) to find installed tools.
  See the [rule format and matching details](architecture/project-rules.md#config) for all fields.
