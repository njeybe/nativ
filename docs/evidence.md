# Acceptance evidence

nativ can show, for each acceptance criterion of a task, which test proved it. A green check alone does not say that. This page covers how to map criteria to checks, read the results, and turn on strict mode. The design is in [architecture/acceptance-evidence.md](architecture/acceptance-evidence.md). A worked example is the login fixture in the test folder, `acceptance-login`.

## Criterion ids

Each line in `acceptanceCriteria` gets an id. If the line starts with an id such as `AC-03: Lock the account after five failed attempts`, that id is used. Otherwise nativ makes one from the text. Moving a line in the list keeps its id. Editing the text makes a new criterion, and the new one needs evidence.

## Map criteria to checks

A task can have an `acceptanceMap`. It has two parts:

- `checks`: named commands that write a test report. nativ reads JUnit XML or TAP. Each check needs a `kind` (`unit`, `integration`, `static-config`, `docs`, `probe`, `journey` or `property`). `unit`, `integration`, `journey` and `property` checks need a `report`.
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

Other fields: `kind` on a criterion sets the least kind of check that may prove it. `files` on a check is part of its fingerprint. `seed: true` is covered below. `property` on a check sets the tool and run count of a property check, covered in [Property checks](#property-checks). `hint` is the next step a worker sees.

A plan with an invalid map is refused where it is written. Set the map with:

- `nativ task add ... --acceptance-map <json or file>`
- `nativ plan edit <taskId> --acceptance-map <json or file>` (architect)
- `nativ plan propose <taskId> --acceptance-map <json or file>`

The value is JSON text, or a path to a JSON file. The option replaces the whole map. A map can change while a task is in progress.

A proposal that loosens the map is held for the owner. Loosening means removing a criterion or evidence entry, removing a `tests` text, `regression`, `review` or `kind`, changing a check's `run`, `report` or `files`, or turning `evidence` into `review`. For a property check, lowering or removing its `runs`, or changing its kind away from `property`, is loosening too. Adding is not loosening.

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
| `missing` | No test matched, the check ran no tests, its kind is too weak for the criterion, or a property check passed with fewer generated inputs than `acceptance.propertyMinRuns` (weak evidence) |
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

- **Seeds.** Set `"seed": true` on a check to give each run a random `NATIV_TEST_SEED`. The attempt records the seed, and a failed run prints the command to rerun it. To reproduce a run, use `nativ verify task-1 --seed <n>`. A property check always gets a seed, as covered in [Property checks](#property-checks).
- **Regression.** Set `"regression": true` on an evidence entry when the task is a bug fix. nativ also runs the check on a clean copy of the commit the task started from, with the check's `files` copied in from the current code. The matched tests must fail there and pass now. If they pass on the old code, the entry fails, because they do not prove the fix. This needs a recorded start commit. Without one, the entry is `missing`.

## Property checks

Use a property check for a criterion that states a rule for every input, such as "a cart total is never negative, whatever discounts apply", or words like "never", "always", "for any", "at most" or "same result". An example test checks only the inputs you wrote down. A property check generates many inputs and runs the rule on each. nativ prints a suggestion when a criterion reads like a rule and has no property check. The suggestion never blocks. Example tests are fine next to it.

**nativ installs no tool.** Install fast-check or Hypothesis in your project yourself. nativ only sets two environment variables for the check:

- `NATIV_TEST_SEED`: the seed. Every run of the check gets one, and `--seed` reuses it.
- `NATIV_PROPERTY_RUNS`: how many inputs to generate. It is `property.runs` of the check, or `acceptance.propertyMinRuns` when that is absent.

Your test must read both variables and pass them to the tool. nativ cannot see whether it did.

### A first property check, step by step

The example is the cart of issue #91. Its fixture is in the repository at `tests/fixtures/property-cart`.

1. **Write the test with the tool.** In JavaScript, with fast-check, the test reads the two variables. With fast-check 5, `fc.assert` returns a promise, so the test must `await` it. Import the library with `import * as fc from 'fast-check'`:

   ```js
   import assert from 'node:assert/strict';
   import { test } from 'node:test';
   import * as fc from 'fast-check';
   import { cartTotal } from './cart.mjs';

   const seed = Number(process.env.NATIV_TEST_SEED);
   const numRuns = Number(process.env.NATIV_PROPERTY_RUNS);

   const item = fc.record({
     price: fc.integer({ min: 0, max: 10000 }),
     quantity: fc.integer({ min: 0, max: 10 }),
   });
   const discount = fc.integer({ min: 0, max: 60 });

   test('AC-7 a cart total is never negative', async () => {
     const cart = fc.array(item, { maxLength: 5 });
     const discounts = fc.array(discount, { maxLength: 5 });
     await fc.assert(
       fc.property(cart, discounts, (items, percents) => {
         assert.ok(cartTotal(items, percents) >= 0);
       }),
       { seed, numRuns },
     );
   });
   ```

   In Python, with Hypothesis, the test reads the run count from the variable into `max_examples`. The seed goes to pytest:

   ```python
   import os

   from hypothesis import given, settings, strategies as st

   from cart import cart_total

   ITEM = st.tuples(st.integers(min_value=0, max_value=10000), st.integers(min_value=0, max_value=10))
   DISCOUNT = st.integers(min_value=0, max_value=60)


   @settings(max_examples=int(os.environ["NATIV_PROPERTY_RUNS"]), database=None)
   @given(st.lists(ITEM, max_size=5), st.lists(DISCOUNT, max_size=5))
   def test_ac7_total_is_never_negative(items, discounts):
       assert cart_total(items, discounts) >= 0
   ```

   Hypothesis takes the seed from pytest's `--hypothesis-seed` option. Pass it from a small Python entry script, not from shell syntax, so the command works in `sh` and in `cmd.exe`. The Python test file in the fixture has such an entry script, and it also writes the JUnit report.

2. **Map the criterion.** Give the check `kind` `property`, the `tool` name and the `runs`. The `report` is required, as JUnit or TAP. The tool name is only a label in the record. nativ does not run it.

   ```json
   {
     "checks": {
       "cart": {
         "run": "node --test --test-reporter=tap cart.property.test.mjs",
         "kind": "property",
         "property": { "tool": "fast-check", "runs": 500 },
         "report": { "format": "tap" },
         "files": ["cart.property.test.mjs"]
       },
       "cart_py": {
         "run": "python3 test_cart.py",
         "kind": "property",
         "property": { "tool": "hypothesis", "runs": 500 },
         "report": { "format": "junit", "path": "cart-report.xml" },
         "files": ["test_cart.py"]
       }
     },
     "criteria": {
       "AC-7": { "evidence": [{ "check": "cart" }] }
     }
   }
   ```

   The `cart` check is the fast-check test, and `cart_py` is the Hypothesis test. Point the criterion's `evidence` at the one you run.

3. **Run it.** `nativ verify task-cart` runs the check and records the result. `task complete` does the same before it finishes the task.

`property.runs` must be a whole number from 1 to 1000000. A property check that has no `report` is refused where the map is written. The check passes only when its matched test passes and the command exits 0.

### What a failure looks like

When the rule breaks, the test's output shows the smallest input the tool could find. nativ reads that output from fast-check, Hypothesis and proptest. The criterion then shows `failed` with the rule id, the seed and the input:

The reason has this shape, with the values from the run (the input is shown as a placeholder here):

```text
NATIV-PROP-001 Property failed after 112 of 500 runs (seed 1834221). Smallest failing input: <input>. Rerun: NATIV_TEST_SEED=1834221 NATIV_PROPERTY_RUNS=500 node --test --test-reporter=tap cart.property.test.mjs
```

The "after N of M runs" part appears only when the tool reports the count. fast-check reports it. Hypothesis does not, so its reason reads "Property failed (seed 1834221)." The seed and run count always come from nativ, not from the tool. In block mode, a failed property check stops completion, like any other failed check.

### Rerun a failure

Rerun the same inputs with the seed from the reason:

```bash
nativ verify task-cart --seed 1834221
```

`--seed` applies to every check that has a seed, which includes property checks. The run count does not change, so the same seed and count produce the same inputs. The rerun command in the reason sets the two variables directly and runs the check's own command, which also works.

### Where the seed and run count show

- **A failure:** the criterion's reason shows the seed, the run count and the smallest input, as above.
- **A pass:** the seed and run count are saved with the check's result in the task's proof file, in the `proofs` folder of the state folder that `nativ where` prints. The check's summary reads, for example, `3 passed, 500 runs, seed 1834221`. `nativ evidence` lists the checks that decided each criterion, but it does not print the seed or the run count.
- **Start-commit run:** with `"regression": true`, the run on the start commit gets the same seed and run count, so the two runs compare fairly.

### Too few runs

A property check that passes with fewer runs than `acceptance.propertyMinRuns` is `missing`, not passed. The reason names the minimum, and the next step is to raise `property.runs`. The default minimum is 100. See [reference](reference.md#configuration).

### fast-check 5 and a missing await

In fast-check 5, a property can fail after the test has reported success, when `fc.assert` is not awaited. nativ keeps the check failed when the matched test passes but the command exits non-zero. Still, always `await fc.assert`.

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

For a task whose newest merge ran the [combined check](reference.md#combined-check), the pack has a **Combined check** line. It names the commit the check passed on and how many checks ran, or the command that failed and the task it clashed with. The line comes from the task's newest merge attempt that ran the check. When a later merge ran without it, for example with `--force`, the line says so: "A later merge ran without this check." The `--json` pack carries the same data as `combined`, plus `laterUnchecked: true` in that case.

## The Tests block

Each completed task has a **Tests** block in the evidence pack, after the combined check. It says what the test check found when the task completed. See [Test integrity](reference.md#test-integrity).

- **Weakened** lines name a file and line, and what was weakened. These are warnings in 3.11.0.
- **Please check** is a table of changed expected values, with the file, the value before and the value after. For a bug fix, or a task that fixes another, it lists every changed value. Otherwise it lists the values in tests the plan does not name. The table has no reason column. The reason, "Expected value changed, please check", is the Why text under "Review these first", and the terminal prints it above the values.
- One line counts the other changed expected values, which the plan names.
- **Number of tests** says why the test count was not compared, when it was not.
- **Test integrity not checked** names the files nativ could not judge, grouped by extension, or the reason the check could not run.

When everything was judged and nothing was found, the block is one line: "No test was weakened." A task finished before this version has no record, and the block says "No record of test changes." The `--json` pack carries the same record as `tests` on each task.

Cell text is escaped, as in the other tables. Long lists are cut and the rest is counted.

## Journeys and artifacts

A criterion can be proved by a journey: a check that runs your app and walks through one feature in a browser tool you already have. Its screenshots, recordings and request and console logs are kept in the state folder, and `nativ evidence` lists their paths and sizes without reading them. See [journeys](journeys.md).
