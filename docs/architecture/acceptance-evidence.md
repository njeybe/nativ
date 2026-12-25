# Acceptance evidence

How nativ proves each acceptance criterion of a task (issue #69). This page is the design: the
shapes, where they live and the decisions behind them. The user guide is `docs/evidence.md`.

## Terms

- **Criterion**: one line of a task's `acceptanceCriteria`, as today.
- **Map**: the task's `acceptanceMap`. It says which checks prove which criteria. The architect writes it.
- **Check**: a named command in the map that writes test results nativ can read.
- **Proof**: what nativ recorded when it ran the checks: one outcome per criterion.

## Criterion ids

A criterion keeps its plain text. Its id comes from the text, so moving it in the list keeps it:

- `AC-03: Lock the account after five failed attempts` has the id `AC-03`. Any `<CAPITALS>-<digits>` at the
  start counts, followed by `:`, `.`, `)` or `-`. The text is what follows.
- A line without one gets `AC-` and the first 6 hex characters of the SHA-256 of its text, with whitespace
  collapsed.
- Two criteria with the same id are an error in the map check.

`--accept` and every existing reader keep working: the list stays a list of strings.

## The map

A new optional task field. A task without it behaves as before.

```json
"acceptanceMap": {
  "checks": {
    "login": {
      "run": "node --test --test-reporter=junit --test-reporter-destination=reports/login.xml tests/login.test.mjs",
      "kind": "integration",
      "report": { "format": "junit", "path": "reports/login.xml" },
      "files": ["tests/login.test.mjs"]
    }
  },
  "criteria": {
    "AC-01": { "evidence": [{ "check": "login", "tests": ["accepts valid credentials"] }] },
    "AC-03": {
      "evidence": [{ "check": "login", "tests": ["locks the account after five failed attempts"] }],
      "hint": "Add a test where the fifth wrong password locks the account and the next login is refused."
    },
    "AC-05": { "review": "The error message is clear to a first-time user." }
  }
}
```

| Field | Meaning |
| :--- | :--- |
| `checks.<name>.run` | The command. Required |
| `checks.<name>.kind` | `unit`, `integration`, `static-config`, `docs` or `probe`. Required |
| `checks.<name>.report` | `{ "format": "junit", "path": "<file>" }` or `{ "format": "tap" }` (read from stdout). Needed for `unit` and `integration` |
| `checks.<name>.files` | The test files the check runs. Part of its fingerprint |
| `checks.<name>.seed` | `true`: nativ passes a random seed (3D) |
| `criteria.<id>.evidence` | One or more `{ check, tests?, regression? }`. Every entry must pass |
| `criteria.<id>.tests` | Text that names test cases. A case matches when its full name contains the text |
| `criteria.<id>.kind` | The least kind of check this criterion accepts. `integration` also satisfies `unit` |
| `criteria.<id>.review` | What a reviewer must judge. A review criterion has no `evidence` |
| `criteria.<id>.hint` | The next step a worker sees when the criterion is not proven |

`checkAcceptanceMap(task)` returns every problem with its path: an unknown check, an id that is not a criterion,
a criterion with both `evidence` and `review`, a `unit` or `integration` check without a report, a `tests` entry
on a check without a report, an absolute path or one with `..`, more than 20 checks or 50 criteria. A plan with an
invalid map is refused where it is written: `task add`, `plan edit`, `plan propose` and the approval.

A criterion the map does not name is **unmapped**.

## Who may change the map

The map is part of the plan, so only plan commands change it:

- `nativ task add --acceptance-map <json or file>`, `nativ plan edit <id> --acceptance-map ...` (architect) and
  `nativ plan propose <id> --acceptance-map ...`. The MCP `task_add` and `plan_propose` tools take `acceptanceMap`.
- A map may change while the task is in progress.
- **H12**: a proposal that loosens the map is held for the owner, before any model call. Loosening means
  removing a criterion entry, an evidence entry, a `tests` text, `regression`, `review` or `kind`, changing a
  check's `run`, `report` or `files`, or turning `evidence` into `review`. Adding is not loosening.
- A worker cannot write the plan or the proof store: both are nativ state.

## Running the checks

`runAcceptance(task, options)` in `src/core/acceptance/run.ts` runs after the task's own check passed, in every
path that verifies a task: `nativ verify`, `nativ task complete` (inline and as a background job) and the
runner. It does not reuse the task command's output, because a background job's clean copy is gone by then.

1. Without a map, or with acceptance mode `off`, nothing runs.
2. Each check that a criterion uses runs once, in order of name, with the task's isolation: a clean copy when the
   profile says so. The report file is deleted first, and only a report written during this run is read.
3. A check that cannot start, times out or writes no report is recorded with that reason. It never passes.
4. The time limit per check is the task's limit.

### Reading results

`src/core/acceptance/reports.ts` is pure: text in, cases out.

```ts
export interface TestCase { name: string; status: 'passed' | 'failed' | 'skipped'; message?: string }
```

- **JUnit XML**: `testcase` elements. The name is the enclosing `testsuite` names and the `testcase` name joined
  by ` > `. A `failure` or `error` child fails it, a `skipped` child skips it. A small reader, no XML library.
- **TAP**: `ok`, `not ok`, `# SKIP` and `# TODO` lines, including the indented subtests node writes.
- The reader takes at most 5 MB and 10,000 cases.

## Outcomes

```ts
export type Outcome = 'passed' | 'failed' | 'missing' | 'skipped' | 'stale' | 'review';

export interface CriterionResult {
  id: string;
  text: string;
  outcome: Outcome;
  /** Why, in one sentence. */
  reason: string;
  /** What to do next; the hint, or one built from the evidence entry. */
  next?: string;
  checks: string[];
  /** The test cases that decided it, by name. */
  cases: string[];
}
```

For one evidence entry:

| Situation | Outcome |
| :--- | :--- |
| A matched case failed | `failed` |
| The check exited non-zero, or could not run | `failed` |
| `tests` given and no case matched | `missing`: "no test matched" |
| No `tests`, and the report has no case | `missing`: "the check ran no tests" |
| Every matched case was skipped | `skipped` |
| The check's kind is weaker than the criterion's `kind` | `missing`: "a static-config check cannot prove an integration criterion" |
| A check without a report that exited 0 | `passed`, only for `static-config`, `docs` and `probe` |
| Otherwise | `passed` |

A criterion takes the worst outcome of its entries, in the order failed, missing, skipped, passed. Unmapped
criteria are `missing`. A review criterion is `review` until a reviewer decides it.

## Fingerprints and staleness

A proof is current only for the code it ran on. Each criterion's fingerprint is the SHA-256 of:

- its id and text, and its map entry;
- the definition of every check it uses;
- the contents of the task's target files and every check's `files`, read from disk, so uncommitted edits, task
  worktrees and folders without git all work. A folder or glob is expanded to its files.

When nativ shows a proof later (`nativ evidence`, `nativ task show`), it computes the fingerprints again. A
`passed` result whose fingerprint differs is shown as `stale` with "the code or the check changed since it ran;
verify again". A review decision goes stale the same way.

## Recording

A new state folder, `proofs`, under the settings root, one file per task: `<taskId>.json`. Its only writer is
`src/core/acceptance/proof-store.ts`. Agents cannot edit it.

```json
{
  "version": 1,
  "attempts": [
    {
      "at": "2026-12-21T09:00:00.000Z",
      "source": "complete",
      "mode": "warn",
      "results": [ { "id": "AC-03", "outcome": "missing", "reason": "...", "fingerprint": "..." } ],
      "checks": [
        { "name": "login", "exitCode": 0, "durationMs": 812, "passed": 3, "failed": 0, "skipped": 0,
          "seed": 1234567, "summary": "3 passed" }
      ]
    }
  ],
  "reviews": [ { "id": "AC-05", "result": "pass", "at": "...", "by": "verifier", "fingerprint": "..." } ]
}
```

- The last 20 attempts are kept. `source` is `verify`, `complete` or `runner`.
- `summary` is at most 300 characters, passed through `redactSecrets`. Raw output is not stored here; a failed
  check's full output goes to the existing log folder and the attempt keeps its path.

## Mode

`acceptance.mode` in the project's config: `warn` (default), `block` or `off`.

- **warn**: results are shown and recorded. Completion is unchanged.
- **block**: a task **with a map** fails its check when a required criterion is not `passed`. Review criteria never
  block a worker; they stay `review` until decided. A task without a map is only warned about, so strict mode can be
  turned on before every task has a map.
- The failure counts as a failed attempt like any other check, so the three-attempt limit, project checks and
  approval gates stay as they are.
- **off**: no checks run and nothing is shown.

## What the worker sees

`acceptanceText(report)` returns the same text everywhere, on stderr in the CLI:

```text
Acceptance: 3 of 4 required criteria verified
AC-03  missing  Lock the account after five failed attempts.
       No passing test matched "locks the account after five failed attempts" in login.
       Next: Add a test where the fifth wrong password locks the account and the next login is refused.
AC-05  review   The error message is clear to a first-time user.
       Waiting for a reviewer: nativ verdict <taskId> --criterion AC-05 --result pass|fail
```

In block mode the result's error is `Acceptance check failed: 3 of 4 required criteria verified (AC-03 missing)`.
A task with criteria and no map gets one line: `Acceptance: 4 criteria, none mapped to a check.`

The result carries the data as `result.acceptance`, so `nativ verify --json`, the MCP tools and the runner log show
the same outcomes.

## Review decisions

`nativ verdict <taskId> --criterion <id> --result pass|fail [--note <text>]` records a decision on a review criterion.
Only the verifier role, the project manager or a person may run it; a worker is refused. The decision carries the
criterion's fingerprint, so it goes stale when the code changes. It is recorded in the proof store, and a
`verdict` event with the criterion id goes to the activity log.

## Behavior checks (3D)

- `seed: true` on a check sets `NATIV_TEST_SEED` to a random 31-bit number for that run, and the attempt records
  it. A failed run says `Rerun: NATIV_TEST_SEED=<n> <run>`. `nativ verify <taskId> --seed <n>` reuses a seed.
- `regression: true` on an evidence entry proves a fix: nativ also runs the check on a clean copy of the commit the
  task started from, with the check's `files` copied in from the current code. The matched tests must fail there and
  pass now. When they pass on the old code, the entry is `failed`: "the test passes without the fix, so it does
  not prove it". Without a recorded start commit the entry is `missing`.
- Scenarios, API assertions and property tests run through the project's own tools; any of them that writes JUnit
  or TAP can prove a criterion.

## Risk policy (3E)

`acceptance.policy` in the config lists rules. A rule applies to a task when one of its target files matches
`files`, or its change kind matches `changeKind`.

```json
"acceptance": {
  "mode": "warn",
  "policy": [
    { "name": "auth", "files": ["src/auth/**"], "require": { "kind": "integration", "review": true } },
    { "name": "migrations", "files": ["migrations/**"], "require": { "kind": "integration", "regression": false } },
    { "name": "docs", "files": ["docs/**", "*.md"], "require": { "kind": "docs" } }
  ]
}
```

- `require.kind` raises the least kind of every mapped criterion. When several rules apply, the strongest kind wins.
- `require.review: true` means the task must have at least one review criterion, or it shows
  `missing: policy auth needs a reviewed criterion`.
- `require.regression: true` means a bug fix (`changeKind` fix) needs a regression entry.
- `require.mode` may set `block` for the tasks a rule covers, in a project that stays in `warn`.
- A policy never lowers anything, and human approval requirements stay as they are.

## The PR evidence pack

`nativ evidence` lists each criterion with its id, outcome, the checks and cases that decided it, when it ran and
whether it is stale. Gaps (missing, failed, stale, review) are listed first. Raw logs are never copied; summaries
are already redacted.

## Files

| File | Job |
| :--- | :--- |
| `src/core/acceptance-map/criteria.ts` | Ids, the map types and `checkAcceptanceMap` |
| `src/core/acceptance-map/loosen.ts` | Whether a new map loosens an old one |
| `src/core/acceptance/reports.ts` | JUnit and TAP readers |
| `src/core/acceptance/evaluate.ts` | Outcomes from cases |
| `src/core/acceptance/fingerprint.ts` | Fingerprints |
| `src/core/acceptance/run.ts` | Runs the checks |
| `src/core/acceptance/proof-store.ts` | The only writer of `proofs` |
| `src/core/acceptance/policy.ts` | The risk policy |
| `src/core/acceptance/text.ts` | The text a worker sees |

`src/core/acceptance/**` belongs to the gate module. `src/core/acceptance-map/**` belongs to the plan module, because
plan validation and the review hard rules need it and may not import the gate.

## Decisions

- **Results from reports, not from exit codes.** A green suite says nothing about one criterion. JUnit and TAP are
  written by node, vitest, jest, pytest, go (with gotestsum) and flutter.
- **The check runs again for the evidence.** It costs a run, but a background job's clean copy is gone, and a mapped
  check is meant to be small. Agents cannot hand in a result.
- **Ids from the text.** Moving a line keeps its id; editing it makes a new criterion, which needs new evidence.
- **Strict only where there is a map.** Projects turn strict mode on before every task is mapped.
