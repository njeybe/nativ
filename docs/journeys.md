# Journeys

A journey is an acceptance check that starts your app, walks through one feature the way a user would, and keeps
what it saw: a screenshot, a recording, and the request and console logs. nativ runs it with your own browser test
tool, Playwright, and judges it like any other check. The design is in
[architecture/journeys.md](architecture/journeys.md). Evidence basics are in [evidence](evidence.md).

nativ does not install Playwright, and it does not ship a browser. A project without it gets a plain message, not a
pass.

## The feature map

A journey names a feature. The features of a plan are its feature map, a list in `master_plan.json`:

```json
{
  "version": 1,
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

- The id is lower-case letters, digits and dashes, at most 40 characters.
- `code` lists 1 to 20 project-relative paths or globs. No `..` and no absolute paths.
- `reach.kind` is `web` (a `path` starting with `/`), `api` (a `route` as `METHOD /path`) or `cli` (a `command`).
- `approvedAt` and `approvedBy` are stamped by nativ, not written by hand.

Only the owner writes the map, from an interactive terminal:

```bash
nativ plan features features.json
```

The command checks the file, prints the features it adds, and prints any loosening: a removed feature, a removed
`code` path, or a changed `reach`. It then asks for a yes. Adding is never loosening. Agents are refused.

`nativ validate` reports an invalid map, and a journey check that names a feature the map does not have.

## Runtime drivers

A driver starts your app for a journey and stops it afterwards. There are three kinds:

| Driver | What nativ starts | Ready when |
| :--- | :--- | :--- |
| `web` | The project's `dev` script, or the `start` setting | The base URL answers with a status below 500 |
| `api` | The project's `start` script, or the `start` setting | The health path answers with a status below 500 |
| `cli` | Nothing. The journey runs the program itself | Always |

Each run does the following:

1. Picks a free port, and passes it as `{port}` in the start command and as `PORT` in the environment.
2. Polls the health path every 250 ms until the app is ready or `readyMs` runs out. A process that exits early
   fails at once, with its last output lines.
3. Gives the app and the browser tool only the variables listed in `verifyEnv`, plus `PORT`,
   `NATIV_JOURNEY_URL` (the base URL) and `NATIV_JOURNEY_DIR` (a scratch folder for this run).
4. Stops the whole process tree and waits until the port refuses connections, then removes the scratch folder.
   This happens after a pass, a failure, a timeout or a crash.

Settings for the drivers and the size limits go in the project's `.nativ/config.json`. Edit that file yourself;
`nativ settings set` does not take these keys.

```json
{
  "journeys": {
    "drivers": {
      "web": { "start": "npm run dev -- --port {port}", "health": "/", "readyMs": 30000 },
      "api": { "start": "npm start", "health": "/health", "readyMs": 30000 }
    },
    "limits": { "screenshotBytes": 2097152, "recordingBytes": 10485760, "logBytes": 524288, "totalBytes": 26214400 }
  }
}
```

- `readyMs` is 1000 to 300000 and defaults to 30000.
- Without a `start` setting, `web` uses the `dev` script and `api` uses the `start` script from `package.json`.
  If neither exists, the journey fails at the `start` step and names the setting to add.
- A missing or invalid value fails loudly and names the setting. Every limit must be a positive number.

## When a task needs a journey

A task that adds or changes a user action on a screen needs a journey. A task that changes only a style or a
text does not. Examples of a user action: submitting a form, saving an order, moving an item in a list.

A UI journey covers:

- The main action, from start to the saved result.
- The saved data, not only what the screen shows. The check reads the data back from the app.
- One failed action, such as a wrong password or a rejected save.
- Keyboard use, where the screen supports it.
- A desktop width and a phone width.
- No uncaught page error.

The journey runs against test data or a stand-in. It never uses the live database.

The architect proposes the feature as a JSON file, and the owner runs `nativ plan features` on that file (see
[The feature map](#the-feature-map)). The architect also suggests `acceptance.mode` `block`. The default stays
`warn`, where a failed journey does not stop the task.

`nativ task add` warns, and does not block, when the target files include screen files (`.tsx`, `.jsx`, `.vue`,
`.svelte`, `.astro` or `.html`, not tests or stories) and the acceptance map has no journey check. The warning is
printed on stderr and the task is still saved. A project without Playwright gets no such warning.

## Writing a journey check

A journey is a check of kind `journey` in the task's acceptance map. It needs a `report` (JUnit or TAP), and a
`journey` object with the `feature` id and the `driver` (`web`, `api` or `cli`):

```json
{
  "checks": {
    "lockout": {
      "run": "npx playwright test journeys/lockout.spec.mjs",
      "kind": "journey",
      "report": { "format": "junit", "path": "reports/lockout.xml" },
      "files": ["journeys/lockout.spec.mjs", "playwright.config.mjs"],
      "journey": { "feature": "login", "driver": "web" }
    }
  },
  "criteria": {
    "AC-03": {
      "evidence": [{ "check": "lockout" }],
      "hint": "Make the fifth wrong password lock the account."
    }
  }
}
```

The project writes its own Playwright config and journey files. nativ only sets the environment:

- Your Playwright config reads `NATIV_JOURNEY_URL` for `baseURL` and `NATIV_JOURNEY_DIR` for `outputDir`, turns on
  screenshots and video, and writes JUnit to the report path.
- A small helper in the journey attaches `console` and `response` listeners and writes the console and request
  logs as JSON files into `NATIV_JOURNEY_DIR`.

The fixture in `tests/fixtures/journey-login/` shows all of this for a login page with an account lockout. Copy
from it. The fixture [tests/fixtures/journey-save](../tests/fixtures/journey-save/) is a second example: a list
whose unit test passes while its save is broken. The journey fails on the saved data and keeps the screenshot.

A journey criterion is stale when the feature's map entry, the journey object, or any file under the feature's
`code` changes. The same rules as other checks apply: strict mode, regression entries and the risk policy.

## Running a journey locally

1. Install Playwright in your project yourself. nativ will not run these:

   ```bash
   npm i -D @playwright/test
   npx playwright install chromium
   ```

2. Make sure the driver can start your app. For `web` and `api`, the project needs a `dev` or `start` script, or
   a `start` setting.
3. Run the task's checks:

   ```bash
   nativ verify task-01
   ```

   `nativ task complete` runs the same checks as its gate. In `acceptance.mode` `block`, a journey that does not
   pass keeps the task from completing.

## Reading the results

A journey that fails prints the failed step and the path of its first screenshot, under the criterion:

```text
AC-03  failed  Make the fifth wrong password lock the account.
       journey lockout: expected text "Your account is locked" (step: expect text)
       Screenshot: <state folder>/proof-artifacts/task-01/2026-12-21T09-00-00Z/lockout/failure-1.png
       Next: Make the fifth wrong password lock the account.
```

Some outcomes name the driver step instead:

| Message | Meaning |
| :--- | :--- |
| `journey driver step ready failed: ...` | The app never answered, or it exited before it did. The lines after it are the app's last output |
| `journey driver step start failed: ...` | No start command was found, or the command could not run |
| `the app stopped during the journey` | The app stopped while the journey ran |

`nativ evidence <task-id>` lists each criterion's artifacts with the kind, path, size and attempt time. It gives
the paths only. It never reads, copies or embeds the content, so the pack stays text. The files stay in the state
folder under `proof-artifacts/<task>/<attempt>/<check>/`:

- `.png` screenshots and `.webm` recordings, opened with any image or video player.
- The request and console logs of the run, as plain JSON files.

Limits, from `journeys.limits`: a screenshot or recording over its limit is dropped and the attempt says so. A log
is cut at its limit. An attempt keeps at most 30 files and `totalBytes` in all. Only the last 20 attempts keep
their artifacts.

Text artifacts have every value from the project's env files replaced with `[redacted]`, and common secret
patterns are masked. Images and video cannot be scanned. Do not type a real password or token into a journey.
Nothing is uploaded; the files stay on your machine.

## Without Playwright

If `@playwright/test` cannot be found from the project folder, the journey is `missing`, not passed:

```text
Journeys need Playwright in this project. Install it yourself: npm i -D @playwright/test, then npx playwright install chromium.
```

Nothing else runs, and nativ does not try to install anything. A `missing` criterion blocks completion only in
`block` mode, like any other missing criterion.

## Not covered

Mobile apps, load tests, production monitoring and the built-in Studio interface are not part of journeys.
