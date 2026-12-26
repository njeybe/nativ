# Project rules

How nativ checks a project's own rules (issue #66). This page is the design: what each file does, the
shapes they share, and the decisions behind them. See the [user guide](../rules.md).

## Terms

- **Rule**: one thing nativ can check. It has a stable id, a mode, a scope, a reason and a fix.
- **Shipped rule**: a check nativ already had, such as the line-length check. Its settings do not change.
- **Project rule**: a rule the owner declares under `rules` in the project's config.
- **Finding**: one place in the code that breaks a rule.
- **Baseline**: findings the owner reviewed and accepted, so only new ones are reported.

## Files

All rule code lives in [src/core/rules/](../../src/core/rules/), owned by the guards module.

| File | Job |
| :--- | :--- |
| [rule-types.ts](../../src/core/rules/rule-types.ts) | Shared types, no code |
| [catalog.ts](../../src/core/rules/catalog.ts) | The shipped rules as data; imports nothing |
| [findings.ts](../../src/core/rules/findings.ts) | Turns findings into text |
| [js-tokens.ts](../../src/core/rules/js-tokens.ts) | Splits a JavaScript or TypeScript file into tokens |
| [module-refs.ts](../../src/core/rules/module-refs.ts) | Reads a file's imports, exports and re-exports from its tokens |
| [rule-files.ts](../../src/core/rules/rule-files.ts) | The files a run sees: on disk, or in memory for a rule's examples |
| [aliases.ts](../../src/core/rules/aliases.ts) | Import aliases from tsconfig and package.json |
| [import-graph.ts](../../src/core/rules/import-graph.ts) | Resolves imports to files or packages and follows re-exports |
| [rule-config.ts](../../src/core/rules/rule-config.ts) | Reads and validates `rules` |
| [check-imports.ts](../../src/core/rules/check-imports.ts), [check-cycles.ts](../../src/core/rules/check-cycles.ts) | The architecture checks |
| [module-map.ts](../../src/core/rules/module-map.ts) | The module map: its format, validation, loading and ownership |
| [check-modules.ts](../../src/core/rules/check-modules.ts), [check-exports.ts](../../src/core/rules/check-exports.ts) | The module and export checks, which read the module map |
| [check-code.ts](../../src/core/rules/check-code.ts), [check-sql.ts](../../src/core/rules/check-sql.ts), [check-colors.ts](../../src/core/rules/check-colors.ts) | The lints over comments and contract checks |
| [rule-baseline.ts](../../src/core/rules/rule-baseline.ts) | Reads, matches and writes the baseline |
| [run-rules.ts](../../src/core/rules/run-rules.ts) | Runs the rules and returns one report |
| [engine.ts](../../src/core/rules/engine.ts) | Loads [run-rules.ts](../../src/core/rules/run-rules.ts) on first use |

`src/modules/guards/index.ts` is loaded by `nativ hook check`, which runs on every tool call. It exports
only [catalog.ts](../../src/core/rules/catalog.ts), [findings.ts](../../src/core/rules/findings.ts), [rule-types.ts](../../src/core/rules/rule-types.ts) and [engine.ts](../../src/core/rules/engine.ts). Everything else loads through
`loadRuleEngine()`, so a tool call never pays for the rule engine.

```ts
/** Loads the rule engine on first use, so hook commands that import the guards module stay fast. */
export const loadRuleEngine = () => import('./run-rules.js');
```

## Shared diagnostics

Every check reports the same shape:

```ts
export type RuleMode = 'off' | 'warn' | 'block';

export interface RuleFinding {
  /** Stable id, such as NATIV-ARCH-001. */
  rule: string;
  /** The effective mode; a rule that is off reports nothing. */
  mode: 'warn' | 'block';
  file?: string;
  line?: number;
  /** What was found: "imports pg". */
  message: string;
  /** Why the rule exists. */
  reason: string;
  /** What to do instead. */
  fix: string;
  /** The files that lead to the finding, for a cycle or a re-export. */
  path?: string[];
}
```

`VerificationResult.ruleFindings` holds them all: shipped rules first, then project rules. `codeShape` and
`contractDrift` keep their shape, so existing readers do not change.

### Shipped rules

| Kind | Id | Setting that holds its mode |
| :--- | :--- | :--- |
| `long-line` | `NATIV-SHAPE-001` | `codeStyle.mode` |
| `long-comment` | `NATIV-SHAPE-002` | `codeStyle.mode` |
| `config-fallback` | `NATIV-CONFIG-001` | `codeStyle.configFallback` |
| `style-drift` | `NATIV-STYLE-001` | `codeStyle.styleDrift` |
| `undocumented-route` | `NATIV-API-001` | `contractDrift.mode` |
| `missing-route` | `NATIV-API-002` | `contractDrift.missingRoutes` |
| `ui-missing-file` | `NATIV-UI-001` | `contractDrift.mode` |
| `ui-missing-component` | `NATIV-UI-002` | `contractDrift.mode` |
| `refactor-behaviour` | `NATIV-REFACTOR-001` | none: a refactor task always blocks |
| `refactor-exports` | `NATIV-REFACTOR-002` | none: a refactor task always blocks |
| `refactor-baseline` | `NATIV-REFACTOR-003` | none: a refactor task always blocks |

[catalog.ts](../../src/core/rules/catalog.ts) holds one record per kind: `{ id, setting, scope, reason, fix }`.

### Text

A project rule finding prints as:

```text
Project rules: 1 finding must be fixed before this task can pass. Fix the code; only the owner changes a rule.

NATIV-ARCH-001  src/services/user.ts:42  imports pg  [block]
Only src/models/** may import the database driver.
Use the project's user repository or move the query into the model layer.
```

A finding with a `path` adds a fourth line, `Path: src/a.ts -> src/b.ts -> src/a.ts`. Blocking findings come
first, then warnings under `Project rules: 2 warnings. Verification is not affected.` Each group shows at
most 10 findings and ends with `...and 3 more: nativ check rules` when there are more.

Shipped rules keep their existing blocks and wording. Each line gains `[NATIV-SHAPE-001, warn]` at its end,
and each block ends with one line per rule in it: `NATIV-SHAPE-001: <reason> <fix>`.

## Verification

`finishVerification` runs the static checks after the task's command, on the real tree:

1. Code shape, contract drift and project rules all run, then the result fails once with every error. A
   worker has three attempts, so it must see everything in one go.
2. Code shape and contract drift run only when the command ran and passed, as before.
3. Project rules also run when the command was skipped. A blocking finding then fails the task: a task
   without a check must not get around a rule.
4. Project rules look only at the task's target files. A task with no target files is not checked.
5. The encoding check runs last, as before.

The verifier does not print. It returns the findings, and `staticCheckText(result)` turns them into text for
the callers: `nativ verify`, `nativ task complete` (CLI and MCP) and the runner. In the CLI this text goes to
stderr.

A `rules` setting that cannot be read fails the check and names the field: a rule that silently stops working
is worse than a failed check. Any other error in the engine fails the check only when a rule is in `block`
mode; otherwise it is a warning.

## Config

`rules` in the project's config is a list. Only the owner can change that file.

```json
{
  "rules": [
    {
      "id": "NATIV-ARCH-001",
      "check": "imports",
      "mode": "block",
      "files": ["src/**"],
      "except": ["src/models/**"],
      "forbid": ["pg"],
      "reason": "Only src/models/** may import the database driver.",
      "fix": "Use the project's user repository or move the query into the model layer."
    }
  ]
}
```

| Field | Needed | Meaning |
| :--- | :--- | :--- |
| `id` | yes | Capital letters and digits in groups, then a three-digit number. Unique |
| `check` | yes | `imports`, `cycles`, `code`, `raw-sql`, `db-tables`, `design-tokens`, `modules` or `exports` |
| `mode` | no, `warn` | `off`, `warn` or `block` |
| `files` | yes | The files the rule covers |
| `except` | no | Files it leaves out |
| `reason` | yes | Why the rule exists, at most 300 characters |
| `fix` | yes | What to do instead, at most 300 characters |
| `forbid` | `imports` or `code` | What these files may not import, or code they may not contain |
| `allow` | `imports` | The only things these files may import. Use `forbid` or `allow`, not both |
| `allowTypeImports` | no, `imports` | `true` lets type-only imports through |

`parseRules(raw)` returns the rules with every default filled in, or throws an `Error` whose message starts
with `Setting rules` and names the entry and the field, such as
`Setting rules[0].files must be a list of file patterns.` It is strict: an unknown field, a repeated id, an
empty list and a missing reason or fix are errors. The areas `NATIV-SHAPE`, `NATIV-CONFIG`, `NATIV-STYLE`,
`NATIV-API` and `NATIV-UI` are reserved for shipped rules.

A project without `rules` lists no files and parses nothing.

### File patterns

`files` and `except` use `matchesTarget`, as a task's target files do: an exact file, a folder ending in `/`,
or a glob with `*`, `**` and `?`. A pattern with `{`, `[` or `!`, an absolute path or a `..` is an error, because
it would silently match nothing.

## Reading a file

`tokenize(text)` returns tokens and drops comments and whitespace:

```ts
export interface Token {
  kind: 'word' | 'string' | 'template' | 'number' | 'regex' | 'punct';
  /** The source text; for a string or template, the text inside the quotes. */
  text: string;
  /** Line number, from 1. */
  line: number;
  /** Column, from 0. */
  col: number;
}
```

- A template holds its text with each `${...}` replaced by `${}`. The tokens inside `${...}` follow it.
- A quote with no partner on its line, such as an apostrophe in JSX text, is one `punct` token. Reading goes on
  right after it, so it never hides the lines below.
- An unclosed `/*`, such as `/api/*` in JSX text, is not a comment. The slash is a `punct` token and reading goes on.
- An unclosed template or comment is tried once per place, so a broken file cannot make reading slow.
- A `/` starts a regex only after nothing, after one of `( , = : [ ! & | ? { ; + - * % ~ ^`, after `=>`, or after
  `return`, `typeof`, `case`, `in`, `of`, `delete`, `void`, `throw`, `new`, `else`, `do`, `await` or `yield`.
  After `}`, `)`, `<` and `>` it is a division or a JSX tag.

`readModule(text)` returns the file's references and its exports:

```ts
export interface ModuleRef {
  spec: string;
  /** Line of the statement's first word. */
  line: number;
  via: 'import' | 'export' | 'require' | 'dynamic';
  typeOnly: boolean;
  /** Names taken from the module; '*' for all of it, empty for a bare `import 'x'`. */
  names: string[];
  /** The statement's tokens joined by one space, for the baseline. */
  text: string;
}

export interface ModuleExports {
  /** Names passed on from another module: `export { a as b } from 'x'`, or an import exported later. */
  from: Map<string, { spec: string; name: string; typeOnly: boolean }>;
  /** Names the file declares itself. */
  own: Set<string>;
  /** Modules passed on whole with `export *`. */
  stars: { spec: string; typeOnly: boolean }[];
}
```

- Static `import` and `export` statements count only outside all brackets, or at column 0. JSX text that looks like
  an import does not.
- `import type`, `export type` and a list where every name is marked `type` are type-only.
- `import('x')` and `require('x')` count anywhere, with a plain string or a template without `${}`.
- `typeof import('x')` and `import('x').Name` are types, so they are type-only. A promise has only `then`, `catch` and
  `finally`; after one of those it is a real import.
- `obj.import(...)`, `obj.require(...)`, `import.meta` and `{ import: 1 }` are not references.
- `import pg from 'pg'; export { pg }` and `export default pg` pass `pg` on.

`.vue` and `.svelte` files are read through their `<script>` blocks: everything else is blanked, and line numbers
stay right. Declaration files (*.d.ts*) are not checked, but imports resolve to them.

## Resolving an import

```ts
export type ImportTarget =
  | { kind: 'file'; path: string }
  | { kind: 'package'; name: string };
```

In order:

1. Drop a `?raw`-style suffix.
2. A relative import resolves from the importing file's folder.
3. A `#name` import uses `imports` in the nearest package.json that has it.
4. An alias uses `compilerOptions.paths`, then `baseUrl`, from the nearest `tsconfig.json` or *jsconfig.json* that
   sets either. `extends` (relative paths) and `references` count too. The longest matching pattern wins.
5. Anything else is a package. Node's own modules get the name `node:fs`, however they were written.

A path is looked up as written, then with *.js* read as *.ts* or `.tsx` (`.jsx`, *.mjs* and *.cjs* in the same way),
then with each source extension added, then as a folder with an index file. When nothing matches, the
target is still a file with the path as written: an import of a generated file must still match `src/db/**`. A
`baseUrl` path counts only when it finds a file. An alias that points into `node_modules`, or a `#name` that maps to
a package, is that package.

### Following re-exports

`import { Pool } from '../models'` takes `Pool` from `pg` when *src/models/index.ts* re-exports it, so it counts as an
import of `pg`. For each name an import takes from a project file:

1. The file declares the name itself: stop, nothing was passed on.
2. The file passes the name on from another module: go on there with that module's name for it.
3. The file has `export *`: look in each of those files. The first that has the name decides. When none has it and
   one `export *` is a package that the rule forbids, the name comes from that package.
4. `*` takes everything, so any name or `export *` that leads to a forbidden module counts.

A file is never visited twice for the same name. This applies to `forbid` only. `allow` looks at the direct import.

The chain also counts when it passes through a file in `except`: a model folder that re-exports the driver hands it
to everyone.

## The checks

A check gets a rule, the files to report on, and the graph. It returns hits:

```ts
export interface RuleHit {
  file: string;
  line: number;
  message: string;
  /** What the hit is about, without positions: "pg", "src/b.ts". Part of the baseline. */
  what: string;
  /** The code at that place with whitespace collapsed. Part of the baseline. */
  text: string;
  path?: string[];
}
```

**`imports`** reports each import, re-export, `require` or `import()` whose target matches `forbid`, or matches
nothing in `allow`. A pattern names a project file by its path (`src/db/**`) or a package by its name. `pg` also
covers *pg/lib/x*, `@scope/*` covers every package in a scope, and `fs` and `node:fs` are the same.

**`cycles`** reports each import that leads back to the file it is in, with the shortest path. Only files the rule
covers count. Type-only imports and `import()` do not count, because they do not run when the file loads. Reporting
each import, not each cycle, keeps the baseline stable when another part of the cycle changes.

**`code`** reports code that contains one of the `forbid` snippets. The snippet and the file are compared token by
token, so spaces, quotes and comments do not matter: `.catch(() => [])` also finds `.catch( ()=>[ ] )`.

**`raw-sql`** reports string and template literals that hold a SQL statement.

**`db-tables`** reports a table named in such a statement that is not in the database contract.

**`design-tokens`** reports raw colors that are not the approved design tokens in the UI spec.

The last two need an approved contract. Without one they check nothing and say so.

**`modules`** and **`exports`** read the [module map](#module-map). Without a map they check nothing and the
report says so. Neither takes `forbid`, `allow` or `allowTypeImports`.

## Module map

The map lives in the project's contract state as `.ai/module_map.json`. `loadModuleMap(root)` returns `null`
when the file does not exist, so a project without one behaves as before. It throws, naming the file, when the
file is unreadable, not JSON or invalid. The map is read at most once per run. Only `nativ plan modules`
writes it, and it runs the same checks before it saves.

```ts
export interface ModuleMap {
  version: 1;
  layout: 'modular-monolith' | 'monorepo';
  modules: Record<string, ModuleSpec>;
  /** Package name to the modules that may import it. A package not listed is not restricted. */
  packages?: Record<string, string[]>;
}

export interface ModuleSpec {
  /** Files and globs the module owns. */
  owns: string[];
  /** Files and globs that `owns` matches but the module does not own. */
  except?: string[];
  /** Public files or globs; each must match one of `owns`. Absent: every file is public. */
  entry?: string[];
  /** Module names it may import, or `*` for any. */
  mayImport: string[] | '*';
  /** Export names its entry files may export. Absent: not checked. */
  exports?: string[];
  note?: string;
}
```

| Field | Needed | Meaning |
| :--- | :--- | :--- |
| `version` | yes | `1` |
| `layout` | yes | `modular-monolith` or `monorepo`. The checks do not read it |
| `modules` | yes | One to 200 modules, each named by letters, digits, `-` or `_` |
| `owns` | yes | A non-empty list of relative paths or globs, with no `..` and no absolute path |
| `except` | no | Relative paths or globs, as `owns` |
| `entry` | no | Relative paths or globs, as `owns` |
| `mayImport` | yes | Module names that exist, or `*` |
| `exports` | no | Export names: identifiers such as `findUser` |
| `note` | no | Text for people |
| `packages` | no | Each module name listed must exist |

Patterns use the same matching as a task's target files: `*`, `**` and `?`, where `**` as a whole folder
part matches zero or more folders. A file belongs to the first module whose `owns` matches it and whose
`except` does not. The map itself may let two modules own one file; the `modules` check reports that for each
covered file, so `owns` should not overlap.

`checkModuleMap(raw)` returns each problem with its path, such as `moduleMap.modules.services.mayImport[0]`
with `names an unknown module`. It refuses an unknown key, an unknown layout or version, no module, more
than 200 modules, an empty `owns`, and an `entry` that lies outside `owns`. Unknown keys are refused so that a
typo cannot switch a check off. `nativ validate` prints these problems under *Module map:*.

### The `modules` check

It reports one hit per import, at the import's file and line, for each file the rule covers:

- `module A may not import module B`: B is not in A's `mayImport`.
- `imports <file>, which is inside module B; its entry is <entry>`: the import lands on a file that is not one
  of B's entries. A bare import of a workspace package is checked against its module and not its entry.
- `module A may not import P`: P is listed under `packages` and A is not allowed to import it.
- `modules form a cycle: A -> B -> A`: at an import from the cycle's smallest module by name. The hit's `path`
  lists the modules.
- `no module owns this file`, or `modules A and B both own this file`, for a covered file.

Imports inside one module are always allowed. An import whose target no module owns is not reported. Only
files the rule covers count for cycles. Monorepo imports count by package name: a bare import of a workspace
package resolves to that package's module.

### The `exports` check

For each module with `entry` patterns, a pattern that matches no project file is a report note. For a module
with `exports`, each name that an entry file exports and the list does not declare is a hit at line 1 of that
file: `module M exports X, which the module map does not declare`. Names that come through `export *` count
when the import graph can resolve them. A declared name that no entry file exports is a report note, not a
hit.

The `modules` check reports a covered file that no module owns, so a rule's `files` should match only the code
the map covers.

## Baseline

*rules-baseline.json* sits next to the config, under the same guard: agents cannot edit it.

```json
{
  "version": 1,
  "entries": [
    {
      "rule": "NATIV-ARCH-001",
      "file": "src/services/legacy.ts",
      "what": "pg",
      "text": "import { Pool } from \"pg\"",
      "at": "2026-12-21T09:00:00.000Z",
      "by": "Ana Cruz",
      "reason": "Goes away with the billing rewrite"
    }
  ]
}
```

One entry covers one finding. For each rule, file and `what`:

1. Pair hits and entries whose `text` is equal.
2. Pair what is left in line order, so an edited import stays accepted.
3. A hit without a pair is reported. An entry without a pair is stale.

Line numbers are not stored, so moving code changes nothing. A second import of `pg` in the same file has no entry, so
it is reported, and the text match makes that the new one.

Only `nativ check rules --accept` writes the file. It needs a person at a terminal, shows every finding, asks, and
records who and why. It also drops stale entries. Verification never writes it.

## `nativ check rules`

Reports on the whole checkout it runs in, also in a task worktree, with the rules and baseline from the main
checkout. `--files` and `--rule` narrow it, `--json` prints the report, and it exits 1 when a blocking finding is
open or the setting is wrong. `--accept [--reason <text>]` is the owner's.

## Milestone check

The queue's milestone check runs every rule over the whole milestone branch, as it does for contract drift. Two
branches that are fine alone can close a cycle once merged. Blocking findings fail the check and go to the fix round.

## Learned rules

A repeated mistake can become a rule, but only the owner turns it on.

- `nativ learn propose "<why>" --rule <json or file>` files a lesson that carries a rule and its examples: files that must
  fail and files that must pass. nativ runs the rule on both and refuses a proposal that does not behave.
- The lesson miner asks for the same JSON when it drafts from repeated findings. A reply that does not pass the same
  test becomes a normal lesson.
- One rule has one proposal. The same rule again adds its evidence to that proposal. A rule the config already has, or one
  the owner rejected in the last 90 days, is not proposed again.
- `nativ review` holds such a lesson for the owner. An agent, the project manager and a delegation cannot approve it.
- When the owner approves it, the rule joins `rules` in the config. Nothing changes until then, and a rejected proposal
  changes nothing.
- A lesson with a rule is not sent to workers: the gate already tells them.

## Limits

- The import checks read JavaScript and TypeScript, and the script blocks of Vue and Svelte. For other languages, run the
  project's own linter through `verifyPhases` or `checks.project`; the check packs suggest one when it is installed.
- An import with a computed name, a CommonJS re-export (`module.exports = require('pg')`) and an alias that only the
  bundler knows are not followed.
- Files over 512 KB are not read. The report says how many.
- This is a guardrail against mistakes, not a sandbox.

## Decisions

- **No new dependency.** TypeScript is a development dependency of nativ, and a project may have any version or none, so
  the reader is nativ's own. It needs tokens and import statements, not types.
- **The config, not a file in the repo.** An agent can edit files in its worktree. It cannot edit the config, so it cannot
  loosen the rule that stopped it.
- **Strict settings.** `codeStyle` falls back to defaults on a bad value. A rule must not: a typo would turn it off without
  a word.
