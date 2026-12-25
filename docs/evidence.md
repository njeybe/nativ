# Acceptance evidence

nativ can show, for each acceptance criterion of a task, which test proved it. A green check alone does not say that. This page covers how to map criteria to checks, read the results, and turn on strict mode. The design is in [architecture/acceptance-evidence.md](architecture/acceptance-evidence.md). A worked example is the login fixture in the test folder, `acceptance-login`.

## Criterion ids

Each line in `acceptanceCriteria` gets an id. If the line starts with an id such as `AC-03: Lock the account after five failed attempts`, that id is used. Otherwise nativ makes one from the text. Moving a line in the list keeps its id. Editing the text makes a new criterion, and the new one needs evidence.

## Map criteria to checks

A task can have an `acceptanceMap`. It has two parts:

- `checks`: named commands that write a test report. nativ reads JUnit XML or TAP. Each check needs a `kind` (`unit`, `integration`, `static-config`, `docs` or `probe`), and `unit` and `integration` checks need a `report`.
- `criteria`: for each criterion id, the `evidence` that proves it. Each entry names a check and, optionally, the test cases by name. A case matches when its full name contains the text in `tests`.

The login example has one check that writes JUnit, and one evidence entry per criterion:

```json
{
  "checks": {
    "login": {
      "run": "node --test --test-reporter=junit --test-reporter-destination=login-report.xml",
      "kind": "integration",
      "report": { "format": "junit", "path": "login-report.xml" },
      "files": ["login.test.mjs", "lockout.test.mjs"]
    }
  },
  "criteria": {
    "AC-01": { "evidence": [{ "check": "login", "tests": ["accepts valid credentials"] }] },
    "AC-03": {
      "evidence": [{ "check": "login", "tests": ["locks the account after five failed attempts"] }],
      "hint": "Add a test where the fifth wrong password locks the account and the next login is refused."
    }
  }
}
```

A criterion can also be a `review`, for a judgement a test cannot make. It has `review` text and no `evidence`. A criterion the map does not name is unmapped and shows as missing.

Other fields: `kind` on a criterion sets the least kind of check that may prove it. `files` on a check is part of its fingerprint. `seed: true` is covered below. `hint` is the next step a worker sees.

A plan with an invalid map is refused where it is written. Set the map with:

- `nativ task add ... --acceptance-map <json or file>`
- `nativ plan edit <taskId> --acceptance-map <json or file>` (architect)
- `nativ plan propose <taskId> --acceptance-map <json or file>`

The value is JSON text, or a path to a JSON file. The option replaces the whole map. A map can change while a task is in progress.

A proposal that loosens the map is held for the owner. Loosening means removing a criterion or evidence entry, removing a `tests` text, `regression`, `review` or `kind`, changing a check's `run`, `report` or `files`, or turning `evidence` into `review`. Adding is not loosening.

## What verify and task complete print

After the task's own check passes, nativ runs the checks the map uses, once each, and prints the result on stderr. In the login example, with AC-03 not yet tested:

```text
Acceptance: 3 of 4 required criteria verified
AC-03  missing  Lock the account after five failed attempts.
       No passing test matched "locks the account after five failed attempts" in login.
       Next: Add a test where the fifth wrong password locks the account and the next login is refused.
```

A task with criteria and no map gets one line: `Acceptance: 4 criteria, none mapped to a check.` `nativ verify --json` and the MCP tools return the same outcomes.

## Outcomes

| Outcome | Meaning |
| :--- | :--- |
| `passed` | The matched tests passed |
| `failed` | A matched test failed, or the check exited non-zero or could not run |
| `missing` | No test matched, the check ran no tests, or its kind is too weak for the criterion |
| `skipped` | Every matched test was skipped |
| `stale` | It passed, but the code or the check changed since it ran. Verify again |
| `review` | A reviewer has not decided it yet |

A criterion takes the worst outcome of its evidence entries. A review criterion is `review` until a reviewer decides it.

## Rerun a stale check

A passed result becomes `stale` when a target file, a check's `files` or the check's definition changes. To refresh it, run the check again:

```bash
nativ verify task-1
```

`nativ verify` runs the checks for the task and records new results. Use `--milestone <id>` or `--all` for more tasks.

## Review criteria

For a review criterion, a reviewer records the decision:

```bash
nativ verdict task-1 --criterion AC-05 --result pass --note "Error text is clear"
```

Only the verifier, the project manager or a person can record it. A worker is refused. The decision carries the criterion's fingerprint, so it goes stale when the code changes. `--note` is at most 300 characters.

## Seeds and regression

- **Seeds.** Set `"seed": true` on a check to give each run a random `NATIV_TEST_SEED`. The attempt records the seed, and a failed run prints the command to rerun it. To reproduce a run, use `nativ verify task-1 --seed <n>`.
- **Regression.** Set `"regression": true` on an evidence entry when the task is a bug fix. nativ also runs the check on a clean copy of the commit the task started from, with the check's `files` copied in from the current code. The matched tests must fail there and pass now. If they pass on the old code, the entry fails, because they do not prove the fix. This needs a recorded start commit. Without one, the entry is `missing`.

## Strict mode, step by step

`acceptance.mode` in the project's config has three values:

- `warn` (the default): results are shown and recorded. Completion does not change.
- `block`: a task **with a map** fails its check when a required criterion is not `passed`. Review criteria do not block a worker. A task without a map is only warned about, so you can turn strict mode on before every task has a map.
- `off`: no checks run and nothing is shown.

Turn it on in this order:

1. Keep `warn`. Add a map to the tasks that matter, starting with the open ones.
2. Run `nativ verify --milestone <id>` and read the outcomes. Fix the `missing` and `failed` entries.
3. Check that the criteria you care about show `passed`.
4. Set the mode by editing the config file yourself. Run `nativ where` and note the `State folder` line. The file is config.json in the `local` folder inside it. Set `mode` under `acceptance`, and keep the other keys:

   ```json
   {
     "acceptance": {
       "mode": "block"
     }
   }
   ```

   If `nativ where` reports `Mode: legacy`, the file is `.nativ/config.json` in the project instead.

A block failure counts as a failed attempt, like any other check. The three-attempt limit and the approval gates stay as they are.

## Risk policy

`acceptance.policy` in the config lists rules. A rule applies to a task when one of its target files matches `files`, or its change kind matches `changeKind`. Two examples:

```json
"acceptance": {
  "mode": "warn",
  "policy": [
    { "name": "auth", "files": ["src/auth/**"], "require": { "kind": "integration", "review": true } },
    { "name": "docs", "files": ["docs/**", "*.md"], "require": { "kind": "docs" } }
  ]
}
```

- `require.kind` raises the least kind of every mapped criterion. When several rules apply, the strongest kind wins.
- `require.review: true` means the task needs at least one review criterion. Otherwise it shows `missing: policy auth needs a reviewed criterion`.
- `require.regression: true` means a fix (`changeKind` `fix`) needs a regression entry.
- `require.mode` can set `block` for the tasks a rule covers, while the project stays in `warn`.

A policy never lowers a requirement, and human approval rules stay as they are.

## The evidence pack

`nativ evidence <ids...>` lists each criterion with its id, outcome, the checks and test cases that decided it, when it ran and whether it is stale. Gaps (missing, failed, stale and review) come first. Raw logs are not copied. See [reference](reference.md#nativ-evidence).

## Journeys and artifacts

A criterion can be proved by a journey: a check that runs your app and walks through one feature in a browser tool you already have. Its screenshots, recordings and request and console logs are kept in the state folder, and `nativ evidence` lists their paths and sizes without reading them. See [journeys](journeys.md).
