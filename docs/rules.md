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
