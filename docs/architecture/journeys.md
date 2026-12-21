# Journeys and visual evidence

How nativ starts the running product, walks through a feature like a user, and keeps evidence a person can look
at (issue #73, Phase 4). This page is the design: the shapes, where they live and the decisions behind them. It
builds on `docs/architecture/acceptance-evidence.md` (#69). The user guide, `docs/journeys.md`, is written after
the code ships.

## Terms

- **Feature**: one thing the product does for a user, with a stable id, the code behind it and a way to reach it.
- **Feature map**: the plan's list of features. A person approves it.
- **Driver**: how nativ starts, health-checks and stops the app for one kind of product (web, API, CLI).
- **Journey**: an acceptance check of kind `journey`. It runs a script in the project's own browser tool against the
  running app.
- **Artifact**: a screenshot, recording, request log or console log a journey run left behind.

Nothing here adds a top-level command. `nativ verify`, `nativ task complete` and `nativ evidence` do the work, and
`nativ plan features` writes the map. A project with no feature map and no journey check behaves exactly as today.

## 4A: The feature map

A new optional top-level field of the plan, `featureMap`, in `master_plan.json`.

```json
"featureMap": {
  "version": 1,
  "approvedAt": "2026-12-21T09:00:00.000Z",
  "approvedBy": "owner",
  "features": {
    "login": {
      "title": "Log in and lock the account",
      "code": ["src/auth/**", "public/login.html"],
      "reach": { "kind": "web", "path": "/login" }
    },
    "orders-create": { "code": ["src/orders/**"], "reach": { "kind": "api", "route": "POST /orders" } },
    "export": { "code": ["src/cli/export.ts"], "reach": { "kind": "cli", "command": "mytool export --all" } }
  }
}
```

| Field | Meaning |
| :--- | :--- |
| `features.<id>` | The id is lower-case letters, digits and dashes, at most 40 characters |
| `title` | One plain line, optional |
| `code` | 1 to 20 relative paths or globs, no `..`, no absolute path. The code that makes the feature work |
| `reach.kind` | `web` (needs `path` starting with `/`), `api` (needs `route` as `METHOD /path`) or `cli` (needs `command`) |
| `approvedAt`, `approvedBy` | Set by nativ when the map is written, never by the author |

`checkFeatureMap(map)` in `src/core/acceptance-map/features.ts` returns every problem with its path: a bad id, an
empty or unsafe `code`, a `reach` that does not match its kind, more than 100 features, an unknown field. It is
pure and belongs to the plan module, like the acceptance map checks.

References by id:

- A journey check names its feature: `checks.<name>.journey.feature`.
- A criterion may name one: `criteria.<id>.feature`. It is for readers; the check decides the proof.
- `checkAcceptanceMap(task, features?)` refuses a journey check whose feature is not in the map, at the places
  that already run it: `task add`, `plan edit`, `plan propose` and the approval.

### Who may change the map

- The only writer is `nativ plan features <file>` (owner only, interactive terminal, like `plan agree`). It shows
  the change, asks for a yes, and writes through `planStore.setFeatureMap` in `src/modules/plan/plan-store.ts`.
- The architect designs the map with the owner and hands over the JSON file; an agent cannot run the command.
  A worker cannot write the plan, and `plan propose` has no feature map option.
- `loosensFeatureMap(before, after)` lists what a new map removes: a feature, a `code` path, or a changed `reach`.
  The command prints these before it asks. Adding a feature or a code path is not loosening.
- `nativ validate` reports an invalid feature map and a journey check naming an unknown feature.
- Loosening the journey part of an acceptance map is held like other loosening (H12): removing a journey check,
  or changing its `run`, `report`, `files` or `journey` field.

## 4B: Runtime drivers

`src/core/acceptance/journey-driver.ts` starts an app and always stops it. Three kinds:

| Driver | Starts | Ready when |
| :--- | :--- | :--- |
| `web` | the project's dev or start script | the base URL answers with a status below 500 |
| `api` | the project's start script | the health path answers with a status below 500 |
| `cli` | nothing | always; the journey runs the program itself |

Settings live in the project config, so only the owner changes them (`nativ settings set`). Defaults come from the
project's scripts: `dev` for web, `start` for an API, found in `package.json`. With none of them, the journey
fails at the driver step and says which setting to add.

```json
"journeys": {
  "drivers": {
    "web": { "start": "npm run dev -- --port {port}", "health": "/", "readyMs": 30000 },
    "api": { "start": "npm start", "health": "/health", "readyMs": 30000 }
  },
  "limits": { "screenshotBytes": 2097152, "recordingBytes": 10485760, "logBytes": 524288, "totalBytes": 26214400 }
}
```

Rules for every run:

1. **Free port.** nativ opens a server on port 0, reads the port and closes it. `{port}` in the command and
   `PORT` in the environment carry it. The base URL is `NATIV_JOURNEY_URL`.
2. **Health polling.** Every 250 ms until `readyMs`; a status below 500 is ready. A process that exits before it
   is ready fails the step at once, with the last lines of its output.
3. **Time limit.** The journey has the task's check limit. The driver has `readyMs` to start.
4. **Always stopped.** `withDriver(config, run)` wraps the run in `finally`. A timeout, a crash of the app, a
   failed journey and an exception all end in `stop()`. It kills the whole process tree (the process group on
   Unix, `taskkill /T` on Windows; `killTree` in `src/core/verifier/executor.ts` is exported for it), then waits
   until the port refuses connections. An exit hook is a last resort when nativ itself is interrupted.
5. **Environment.** `buildVerifyEnv(settings.verifyEnv)` only, plus `PORT`, `NATIV_JOURNEY_URL` and
   `NATIV_JOURNEY_DIR`. The app and the browser tool see no other variable, in every isolation mode.
6. **No leftovers.** Scratch output goes to one folder under the OS temp folder, removed in `finally`. A clean copy
   is removed by the existing isolation plan. A run that leaves a process, a bound port or a temp folder is a
   defect, and the tests check all three.

The driver step has names that reach the worker: `start`, `ready`, `run`, `stop`. A failure carries its step.

## 4C: The `journey` check kind

A journey is an acceptance check, so every #69 rule applies: strict mode, staleness, regression proofs, the policy.

```json
"checks": {
  "lockout": {
    "run": "npx playwright test journeys/lockout.spec.mjs",
    "kind": "journey",
    "report": { "format": "junit", "path": "reports/lockout.xml" },
    "files": ["journeys/lockout.spec.mjs", "playwright.config.mjs"],
    "journey": { "feature": "login", "driver": "web" }
  }
}
```

- `kind: "journey"` needs a `report` (JUnit or TAP) and a `journey` object with `feature` and `driver`.
- `journey` satisfies a criterion that asks for `integration` or `unit`. It is stronger than both.
- `runJourney` in `src/core/acceptance/journey-run.ts` starts the driver, runs `check.run` with the base URL and
  artifact folder in the environment, stops the driver, and returns the same `CheckRun` as any check. The existing
  JUnit and TAP readers and `evaluate` decide the outcome. Core imports no browser library.
- The project writes its Playwright config and journeys. The config reads `NATIV_JOURNEY_URL` for `baseURL` and
  `NATIV_JOURNEY_DIR` for `outputDir`, turns on screenshots and video, and writes JUnit to the report path.
  A tiny project-owned helper attaches `console` and `response` listeners and writes `console.json` and
  `requests.json` into that folder. The fixture shows all of it, and the user guide copies it.

| Situation | Outcome |
| :--- | :--- |
| The browser tool is not installed in the project | `missing`, with a plain install message (below) |
| The driver cannot start or never answers | `failed`: "journey driver step ready failed: ..." |
| The URL is wrong or the app answers only errors | `failed`, naming the `run` step and the failing step text |
| A case failed | `failed`, with the case's message and the screenshot path |
| The app crashes during the run | `failed`: "the app stopped during the journey" |

The install message names the tool and the command, and nativ runs neither: `Journeys need Playwright in this
project. Install it yourself: npm i -D @playwright/test, then npx playwright install chromium.` Detection resolves
`@playwright/test` from the project folder; nativ never installs anything.

A worker whose journey fails sees the failed step, the artifact path of the screenshot, and the criterion's hint:

```text
AC-03  failed  Lock the account after five failed attempts.
       journey lockout: expected text "Your account is locked" (step: expect text)
       Screenshot: proof-artifacts/task-1/2026-12-21T09-00-00Z/lockout/failure-1.png
       Next: Make the fifth wrong password lock the account.
```

## 4D: Artifacts

A new state folder, `proofArtifacts`, under the settings root, next to `proofs`: `proof-artifacts/<taskId>/<attempt>/
<check>/`. Its only writer is `src/core/acceptance/journey-artifacts.ts`; `proof-store.ts` stays the only writer
of `proofs`. The attempt in the proof file lists its artifacts:

```json
"artifacts": [{ "check": "lockout", "kind": "screenshot", "file": "failure-1.png", "bytes": 48211 }]
```

`CheckSummary` gets an optional `artifacts` list. Kinds: `screenshot` (png), `recording` (webm), `requests` and
`console` (json).

- **Collected from `NATIV_JOURNEY_DIR`** after the run, only those four kinds. Anything else is ignored.
- **Size limits** from `journeys.limits`: a file over its limit is dropped and the attempt says so; a log is cut
  at its limit; at most 30 files and `totalBytes` per attempt.
- **Secrets.** Text artifacts have every value found in the project's env files (`loadEnvFiles`) replaced with
  `[redacted]`, and `redactSecrets` runs over them. Images and video cannot be scanned: the guide says so, and
  a journey should not type a real secret.
- **Local only.** Nothing is uploaded, and nothing leaves the settings root except the Studio route below, which
  serves a file to the signed-in owner on loopback.
- **Pruning.** `recordAttempt` keeps the last 20 attempts; the artifact folders of attempts that fall out are
  removed in the same call. A folder with no attempt is also removed.
- **Evidence.** `nativ evidence` lists each criterion's artifacts (kind, file, size, attempt time) and never
  copies, embeds or reads their content. A pack stays text.

## 4E: Review in Studio

Studio is the separate `studio/` workspace (#64). It reads Core through the versioned zod contract in
`src/modules/studio-api/index.ts`.

- Core adds three routes (a MINOR bump, 1.0.0 to 1.1.0): `GET /api/pipeline/proofs?task=<id>` (criteria with
  outcome, reason, stale flag and artifact list), `GET /api/pipeline/proofs/artifact?task&attempt&check&file`
  (the file, with a fixed content type, path checked, owner session only) and `POST /api/pipeline/proofs/decide`
  (human only; `{ task, criterion, result, note? }`, through `addVerdict`, so the fingerprint rule of #69 holds).
- A later MINOR bump (1.1.0 to 1.2.0) adds an optional `manualReview` boolean to each criterion in
  `GET /api/pipeline/proofs`. It is true when the task's acceptance map records a review for the criterion, whatever
  its outcome or freshness, so a stale manual criterion can still take a new decision. Older Cores omit it, and the
  host then treats no criterion as a stale manual one.
- The host proxies them, validates the answers with the shared schemas and keeps its own browser-facing shape in
  `studio/src/live/contract.ts`.
- The UI shows each criterion's screenshot and recording and **Pass** and **Fail** for review criteria. It
  is a Review panel opened from a task's detail, because the six Studio screens are the approved baseline and have
  no Review destination. A new destination would need the owner's design approval.
- The built-in Studio UI in `src/server/studio-ui` is not changed.

## Staleness

`criterionFingerprint(root, task, id, features?)` hashes more for a journey criterion:

- the feature's map entry (`code`, `reach`) and the check's `journey` object;
- the contents of every file the feature's `code` expands to, plus the check's `files` (the journey and its config).

So a change to the feature map entry, the journey files or the covered code makes the proof `stale`, shown the
same way as in #69. A criterion with no journey check hashes exactly what it hashed before, so earlier proofs stay
current. A journey whose feature left the map is `missing`: "feature login is not in the feature map".

## Files

| File | Job |
| :--- | :--- |
| `src/core/acceptance-map/features.ts` | Feature map types check and loosening |
| `src/core/acceptance-map/criteria.ts` | `journey` kind and its check fields |
| `src/modules/plan/plan-store.ts` | `setFeatureMap`, the only writer of the field |
| `src/core/acceptance/journey-driver.ts` | Free port, start, health, stop |
| `src/core/acceptance/journey-run.ts` | Runs a journey check, tool detection |
| `src/core/acceptance/journey-artifacts.ts` | The only writer of `proofArtifacts`, limits, redaction, pruning |
| `src/server/routes/proof-routes.ts` | The three Studio routes |

`src/core/acceptance/**` belongs to the gate module and `src/core/acceptance-map/**` to the plan module, as for #69.
New files import other modules through `src/modules/<name>/index.ts`.

## Decisions

- **The project's browser tool, not ours.** Core stays free of a browser dependency; the project's version and
  config decide what runs. Missing tool means `missing`, never a silent pass and never an install.
- **Owner-only map writes.** The map says what counts as a feature, so it is the one plan field an agent cannot
  write. The architect drafts it; the owner applies it.
- **Artifacts beside the proofs, not inside.** It keeps one writer per state folder and lets the proof file stay
  small and quick to read.
- **Always stop, then check the port.** A killed parent is not enough; the tree is killed and the port must close
  before the run returns.
- **Strict only where a map exists**, as in #69.
- **Out of scope:** mobile apps, load tests, production monitoring, and the built-in Studio UI.
