# Changelog

## Unreleased

### Added

- The test check reads weakened tests in twelve languages: Dart, Swift, Objective-C and Rust are new. It warns about a removed or commented-out test, a skip or focus marker, an always-true check and an early return, and about a test setting or command that runs fewer tests. Nothing new is refused yet; these are warnings until 4.0.0 (#126). See [Test integrity](docs/reference.md#test-integrity)
- A changed expected value is listed for review with its old and new value when the task is a bug fix or the plan does not name that test (#126). The number of tests that ran is compared with the start of the task when it can be read (#126).
- A task that completes shows its test warnings in the terminal and keeps a record. `nativ evidence` has a **Tests** block for each task (#126). See [Acceptance evidence](docs/evidence.md#the-tests-block)
- A planned test removal, `--retires-tests`, works for any test path nativ recognises and for stored snapshot files (#126).

### Changed

- Each language the test integrity check reads is now one JSON file in `data/languages/`, instead of code. Removed or skipped tests are still refused as before. One difference: text of another language quoted inside a JavaScript test file no longer counts as a test (#146). See [Language files](docs/languages.md)

### Fixes

- Only the owner can switch the profile, in a terminal. Scripts that switch it without a terminal now stop working unless they set `NATIV_HEADLESS_OVERRIDE=1`, the explicit override (#179). See [Command map](docs/reference.md#nativ-profile)
- `nativ setup --enforcement warn` on a project that blocks is owner only (#179)
- The agent guard refuses `nativ profile prototype`, `solo` and `enterprise`, and `nativ setup --enforcement` (#179)
- An agent shell may not set `NATIV_HEADLESS_OVERRIDE` or `NATIV_CI_OVERRIDE`, and the agent guard also refuses owner-only commands run as `cli.js` or with a version tag (#179)
- `nativ profile` shows the values in use and marks each one that differs from the profile (#179)
- `nativ settings set testIntegrity block` or `off` works for the owner (#179)
- A saved `testIntegrity: block` now works under the prototype profile (#179)
- `solo` is shown as block for test integrity, which is what it does (#179)
- A weakened test whose file name has non-ASCII letters is now refused like any other (#126).
- Two tasks that each pass alone could break the branch when both were merged; the combined result is now checked first (#127). `nativ worktree merge`, the Studio and the queue first merge the task into a temporary checkout of the receiving branch and run the checks there. The branch moves only when they pass. A clash names the other task and sends the merging task back, and its worktree gets the combined code. A third clash blocks the task. Merges run one at a time. When the branch has not moved since the worktree was created, nothing extra runs. Such a merge takes as long as the checks it runs. Additions: a new record file, `merges.json`, and a `combined` field in `nativ evidence`. See [Combined check](docs/reference.md#combined-check)

## 3.10.1 - 2027-01-02

### Fixes

- A plan change that could not be saved, for example on a full disk, is no longer reported as done. The command exits with an error and the reason, and writes no event. When part of the work was already stored, the message says what was stored and how to finish (#166)

## 3.10.0 - 2026-12-27

### Added

- Property checks (#91): an acceptance check of kind `property` runs a property test, such as fast-check or Hypothesis, with a recorded seed and run count. nativ passes the seed as `NATIV_TEST_SEED` and the run count as `NATIV_PROPERTY_RUNS`; the test must read them, and nativ installs no tool. A failing property shows `NATIV-PROP-001` with the seed and the smallest failing input, and `nativ verify <task> --seed <n>` reruns it. A pass with fewer runs than `acceptance.propertyMinRuns` (default 100) is `missing`. A criterion that states a rule gets a suggestion, which never blocks. A project with no property checks sees no change. See [Property checks](docs/evidence.md#property-checks)
- Module map (#90): a project can describe its modules and what each may import, and two project rules check it. `modules` reports an import the map does not allow, an import past a module's entry file, a package imported outside the modules that may use it, a cycle between modules, and a covered file that no module or two modules own. `exports` reports an entry file that exports a name the map does not declare. Only the owner writes the map, with `nativ plan modules`; `nativ plan suggest-modules` prints a first one from the code and writes nothing. Both rules start in `warn` mode and can be accepted into the baseline. A project with no map sees no change. See [Module map](docs/rules.md#module-map)
- Hotspots (#90): `nativ scorecard --hotspots`, with `--since` and `--json`, ranks source files by completed task changes, findings, baselined violations and lines over the 300-line limit, over the last 30 days by default. `nativ review` prints the three worst after its list when it lists proposals. See [Hotspots](docs/rules.md#hotspots)
- Refactor proposals (#90): `nativ plan propose --refactor <file>` drafts a refactor task for a hotspot. Nothing changes until you approve it with `nativ plan approve`, which adds one pending task to the active milestone. An open proposal for the same file is refused as a duplicate. See [Refactor a hotspot](docs/rules.md#refactor-a-hotspot)
- Refactor gate (#90): a task with a refactor runs three more checks after its own check. NATIV-REFACTOR-001 keeps the tests that passed at the start commit and the acceptance evidence. NATIV-REFACTOR-002 keeps module exports unless the module map declares a new one. NATIV-REFACTOR-003 blocks new baseline entries and needs at least one fewer where the file had some. A finding is a failed attempt. Tasks without a refactor run as before
- Baseline shrink (#90): a task that completes in the main checkout, or a worktree merged with `nativ worktree merge`, removes the baseline entries of its files that no longer match a violation, and prints one line. It only removes entries. Every change to the baseline, including `nativ check rules --accept`, appends a line to the baseline history, which counts entries per rule and per module
- Agent shells are refused commands that write to or delete from the system credential store, as well as commands that read it. This is a pattern guard for common commands, not a sandbox (#116)
- `nativ models --disconnect` is marked as a person-only option in its command record. Agents and headless runs are refused (#116)
- Studio API 1.6.0 describes the provider key routes, worktree actions, messages, triage, usage, risk, digest and benchmarks (#104)
- Plain explanations: a plan change, lesson or escalation can carry `--explain`, with its question, what a yes and a no change, the risk, whether it can be undone and advice. nativ checks the wording before the request is filed. A held request gets its explanation from the reviewer, and `nativ explain <kind> <id>` shows or writes one (`--again` for a simpler version). See [Plain explanations](docs/reference.md#plain-explanations)
- Outcome text for the business report: `nativ task add --outcome`, `--expected` and `--milestone-outcome`, `nativ task complete --result` and `nativ task block --problem`. Each text gets the same wording check, and a date is only stored when the team gave one
- Business report: `nativ scorecard --report this-week|last-week|milestone` prints results, quality, cost, open risks and what is missing, from stored records only, with no model call. `--json` is available. See [`nativ scorecard`](docs/reference.md#nativ-scorecard)
- Studio API 1.7.0 carries explanations, outcome fields and the business report. The change is additive
- Agent instructions ask for plain words in every request, every finished task and every blocked task, written for a business owner
- Studio for a business owner (#104): Overview is a weekly report with Needs you, Finished, In progress, At risk and Cost. Needs you is a page of questions, each with a decision card: what a yes and a no change, the risk, the advice, and a closed Technical details. Activity has Updates, Past decisions (with undo where Core allows it) and Reports (with Copy report). An agent can be messaged from Agents → Directory. See [Studio for a business owner](docs/reference.md#the-new-studio)
- Settings → Technical (#104) is one closed area with worktrees (merge and remove), code changes and file risk, usage, benchmarks (run with a confirmation), transcripts and raw logs, the agent run timeline, providers and keys (refresh all), triage, project limits, database and previous Studio, and add task
- Ctrl K or Cmd K opens Find a page on every page: pages, reports, waiting decisions, tasks and Technical tools by name, and Refresh project. / focuses the task search on Tasks (#104)
- Provider keys can be added, replaced and removed in Studio. Each change needs the 6-digit code that `nativ studio` prints in its terminal, valid for 2 minutes. Three wrong codes wait 30 seconds, then 2 minutes, then 10 minutes (#116). See [Providers](docs/reference.md#providers)
- `tests/test-studio-deprecation.mjs` checks that the previous Studio shows its deprecation line once and still serves its dashboard

### Changed

- Owner escalations: only a plain order to delete whole code files by path (`delete src/a.ts` or `delete the files src/a.ts and tests/b.mjs.`, ending the text or a full stop) stays with the project manager. Every other deletion, and any drop, remove, destroy, prune, empty, discard, purge, erase, wipe or clear of a database object in one sentence, goes to the owner (#122)
- Studio pages use plain business names and the approved business design (#104, #111). Ctrl K no longer focuses the page search; it opens Find a page
- Settings shows your project name, Appearance and one Technical row; the project limits, Home layout and database tools moved under Technical (#104)

### Removed

- The built-in example version of Studio, with its sample data and demo state controls, is removed. `nativ studio` shows the live Studio as before

### Deprecated

- The previous Studio (`nativ studio --legacy` and `nativ db ui`) is deprecated. It shows one line on every page saying so, and it still works. Removal needs your explicit approval in issue #104; `nativ studio --legacy` keeps working until then. See [migration](studio/docs/migration.md)
- Eight old command names still work and print one line on stderr: `tasks` (use `task list`), `task verify` (`verify`), `runs replay` (`runs show`), `worktree cleanup` (`worktree remove`), `queue start` (`run`), `queue status` (`run status`), `queue pause` (`run pause`) and `queue stop` (`run stop`). They keep the same output and exit codes, and will be removed in the next major release, not before (#79). See [Deprecated command names](docs/reference.md#deprecated-command-names)

### Fixes

- An escalation that is for the owner (#122) always names a command that works: `nativ triage <id>` accepts it at the project manager stage, `settle` refuses it and names that command, and `--all` gives it as the reason it is skipped.
- Lessons are judged against a real baseline (#114). A baseline with fewer than 5 earlier tasks in the same role and area is unknown, shown as "vs unknown before", and is never stored as 0%. A real 0% on 5 or more tasks stays 0%
- Every way to approve a lesson stores its calculated baseline: Studio, `nativ learn approve`, agent review, bulk review and the project manager's decision. The approval function needs the baseline at compile time. A lesson with no role or no files is compared with every earlier task, and archived tasks count by the role and files they had in the plan
- A lesson approved before this fix gets its baseline once, from the tasks finished before its approval, on the next lesson pass or `nativ lessons mine`. These lessons are never expired for no gain; with 8 or more deliveries and no gain they appear as retire candidates for you to decide. The 60-day stale rule still applies. A second pass changes nothing
- Lessons approved after this fix still expire for no gain as before, once they have 10 deliveries and no gain over a known baseline
- An unreadable activity log no longer stops a lesson approval: the baseline is stored as unknown and one line on stderr names the lesson. Recalculating older lessons still stops on a read error and saves nothing
- Rejecting a lesson reads no history
- After an approved release of a blocked task, the next start takes a new start point for the scope check and the no-change check, so commits of other tasks made meanwhile no longer count as the task's change (#76). The check for deleted or weakened tests keeps the original start. A plain restart and `nativ task reclaim` change nothing
- A check change that only puts `npm ci` or `npm --prefix <folder> ci` in front of the unchanged check no longer needs your approval. Any other step in front still does (#75)
- The missing-field message of a lesson decision lists only the fields a lesson needs: `--source`, `--risk` and `--reason` (#67)
- The refusal for setting the state-folder variable in an agent shell names what matched and the ways out. What is refused did not change (#48)
- `nativ init` says what the user-level deny rules do, and that nothing is left to do after a yes (#112)
- The code style rules tell workers to reuse existing helpers and to build only what the task asks for (#105)
- A provider API key is tried with the provider before it is saved. A key the provider refuses, rate-limits or cannot check is never saved, and the saved key stays as it was. A key that is saved but fails the access check is removed again and the previous key is put back (#116). See [Saving a key](docs/reference.md#providers)
- Network errors from provider model lists and key checks no longer carry the raw error text, the provider's text or the key. They give a fixed code and a plain reason (#116)
- A key set in a `NATIV_` variable is never changed by Studio. Saving or removing a key there is refused, and the message says to unset the variable (#116)
- Every Studio route that changes something needs a person. Without the owner launch cookie it answers `403 HUMAN_KEY_REQUIRED` and changes nothing (#104)
- A worktree whose task is running cannot be removed from Studio (#104)
- A provider key that Studio reported as working had not been tried with the provider. Studio now checks a key with the provider before it saves it, and a key the provider refuses is never saved (#116). See [Saving a key](docs/reference.md#providers)

- Codex sandbox (#124): git and other commands no longer fail when they really worked. The sandbox reports an error after a run that finished, and nativ now reads the exit status. When the sandbox blocks nativ's data folder, nativ prints a short message that says to use the nativ MCP tools instead, not an error dump. A check that never ran, because the data folder was blocked or the job was still running, is not counted as an attempt
- API drift for other backends (#131): for Python, Java, Kotlin, Go, Ruby, PHP, C# and Rust backends, the drift report says API drift is not checked and lists no missing routes. Evidence and `nativ doctor` say the same. Routes served but not in the contract are still listed for JavaScript and TypeScript code
- Effort for chat agents (#123): an agent started from a Claude Code chat gets its role's effort on Claude Code 2.1.292 and later. On an older or unknown version nativ leaves the effort out and says why. The milestone check passes the role's effort to Claude Code too. The activity log records the effort an agent really ran with
- Target files outside the project (#133): `task add`, `task quick`, `plan propose` and `plan edit` refuse a target file outside the project and name the path. `nativ validate` reports such a target in an open task
- Starter checks (#130): nativ suggests a starter check for Android, Kotlin Multiplatform, Swift packages, iOS with a shared scheme, .NET and Rails projects. Each service folder in a multi-service project gets its own check in that folder. When no real check was found, `nativ doctor` and `task next` warn and say how to set one with `nativ plan edit <taskId> --verify`

## 3.9.0 - 2026-12-26

### Added

- Project rules: a project can declare its own rules, such as "only `src/models/**` may import the database driver". `nativ verify` and `nativ task complete` report a violation with the rule, file, line, reason and fix, and a rule in `block` mode fails the task. Checks cover imports, import cycles, forbidden code, raw SQL, database table names and design tokens. `nativ check rules` runs them on demand, and only a person can accept existing violations with `--accept`. A repeated mistake can become a rule proposal that only the owner can turn on. A project with no `rules` setting works as before. See [project rules](docs/rules.md) (#66)
- `nativ run`, `nativ run status`, `nativ run pause` and `nativ run stop` are shortcuts for the `nativ queue` commands, which still work. `nativ config` shows the models and parts in use, read-only (#65)
- Model list has the current Claude models: Claude Fable 5.2 (`claude-fable-5-2`), Opus 5.6 (`claude-opus-5-6`) and Sonnet 5.6 (`claude-sonnet-5-6`), with their official prices and the low to max effort levels. `nativ models` lists them; no default model or role setting changes
- UI tasks ask for a journey (#108). The architect guides say when a task needs a browser journey, what it covers and that it runs on test data, never the live database. The frontend and verifier guides write, run and review the journey and its screenshots. `nativ task add` warns, and does not block, when a task targets screen files and its acceptance map has no journey check, in a project with Playwright. See [journeys](docs/journeys.md)
- `nativ studio` opens the new Studio on this computer and keeps it signed in until Studio stops. Core runs in this terminal, and the Studio host runs as its own process at `127.0.0.1`. The browser signs in through a sign-in link that `nativ studio` opens. The link works until Studio stops, so do not share it. Press Enter in that terminal to print the same link again, and the link is printed when the browser does not open. Each project's browser cookie is named by its port, so two projects open at once do not sign each other out. Ctrl+C ends it
- `nativ studio` options: `-p, --port` (default 4790) and `--no-open`. Studio has no prompt and no commands: Ctrl+C stops it, and a signed-out tab asks for Enter in that terminal
- If the Studio files are not in the install, `nativ studio` says so and opens the previous Studio. If the Studio stops after it starts, nativ keeps running and prints a link to the previous Studio. It does not open it
- Acceptance criteria can be mapped to the checks that prove them. A task's `acceptanceMap` names test reports (JUnit or TAP) and the test cases that prove each criterion. `verify` and `task complete` show each criterion as passed, failed, missing, skipped, stale or review, and `acceptance.mode` (`warn`, `block` or `off`) sets whether a task with a map fails on an unproven criterion. Covers seeds, regression proofs, the risk policy, review verdicts per criterion and the evidence pack. See [evidence](docs/evidence.md) (#69)
- Journeys: an acceptance check of kind `journey` starts the app (web, API or CLI driver), runs the project's own Playwright tests against it and keeps the screenshots, recordings and request and console logs as evidence. A feature map in the plan, written by the owner with `nativ plan features`, says which features a journey covers. Without Playwright the check is `missing` with an install message; nativ installs nothing. See [journeys](docs/journeys.md) (#73)
- `GET /api/pipeline/version` on the Studio server returns the Studio API version and the nativ package version. It needs no owner key and changes no other route. The Studio API contract is a zod-only module, `src/modules/studio-api`, that the Studio host checks at startup (#64)
- Studio live: one task inspector opens from Agents, Tasks, Activity and Needs you. Its tabs are Overview, Transcript, Changes, Checks, Evidence and Decisions. Transcript shows the structured run by default, and the raw log sits under its own Raw log switch. Changes shows the task's diff or the worktree diff, including branch-only worktrees. Checks shows each verification command with its result, attempts and time. Evidence holds the proofs for every artifact kind. Decisions lists the task's proposals and decision history
- Studio live: the URL hash holds the page, Tasks tab, milestone, open task or run, and inspector tab, so a link reopens the same view and Back works. The existing `?review=requests` link still works. An Activity event that names only a run opens that run
- Studio live: Tasks has Board, Flow and Worktrees tabs. Flow shows the selected milestone's dependencies and opens a task's inspector. Worktrees is one list; each row opens that task's Changes, or the branch's changes when there is no task
- Studio live: a Settings page has sections for this browser and for the project. **This browser** holds appearance, stored only in this browser. **Project** holds the numeric project settings and Home layout; a Studio that can make changes can change them, and read-only and offline sessions only see them. Saving a project setting says what changes for everyone. The settings dialog in live mode links to this page
- Studio API 1.4.0 (additive): schemas for task runs, logs, transcripts, changes, worktrees and their diff, scorecard, home, and the task `verificationCommand`. Decision history items list the plan task ids they name
- Studio API 1.5.0 (additive): escalation records carry a `seen` version stamp, a SHA-256 hash of the content the owner decides on (type, details, proposed patch, summary, reason, recommended action, affected contracts, classification and triage fields). Bookkeeping fields such as timestamps and status are left out
- Studio live: a **Host tools** section in Settings says which tools open only on the computer running nativ (database tables, schema drift and migration preview, record editing, provider credentials, sensitive decisions). It gives the steps to open them there, and makes no request. The database tool stays in Core's own page. See [migration](studio/docs/migration.md) and [live monitoring](studio/docs/live-monitoring.md)
- Studio live says why data is missing. Core unreachable shows an offline notice; Core that changed to an incompatible version is rechecked while Studio runs, and shows a wrong-version screen; a browser older than the host asks for a reload. Owners see whether providers loaded, failed, or none are connected
- Studio live pages follow the approved design: Overview with a progress ring and blocked work, an Agents timeline with a time axis and last-report marker, an agent directory with next-run models, a Tasks board with milestone picker, search and filter, plus Flow and Worktrees, an Activity chart with per-agent and failure views, and Models with worker default, provider counts and effort levels. The plan controls sit beside the page title
- Studio live screens never import the sample data. A test keeps it that way
- `scripts/check-studio-crash.mjs` checks the real `nativ studio` on Linux and Windows CI: the launcher and host are killed, the host freezes, and the launcher gets signals, with both ports closed afterwards. On Linux it also closes a pseudo-terminal. `scripts/studio-launch-timing.mjs` times the start, the first snapshot per Core route, memory and the stop. It reports numbers only and never fails on a slow result
- Phase 2 measurements of Studio's launch and Core's CLI are in [docs/studio/measurements/phase2.md](docs/studio/measurements/phase2.md)

### Changed

- `nativ --help` lists the 10 everyday commands in three groups. `nativ --help-advanced` adds the maintainer commands, and `nativ --help-all` lists every command. Bare `nativ` prints a short project summary instead of the help. Every existing command keeps working (#65)
- `nativ studio --legacy` opens the previous Studio page on port 4983, as `nativ studio` did before. `nativ db ui` is unchanged.
- The npm package includes a built Studio in `dist/studio`, with a `THIRD_PARTY_LICENSES.md`. Release and the Studio CI workflow build and check it before publishing, and `npm publish` by hand is refused when it is missing
- Core's Studio server requires the owner launch cookie on more routes. `POST /api/pipeline/tasks/action`, `POST /api/pipeline/tasks/dispatch`, `POST /api/pipeline/stop`, `GET`, `POST`, `PUT` and `DELETE /api/data`, `POST /api/connect` and `POST /api/export-contract` answer `403 HUMAN_KEY_REQUIRED` without it and change nothing. Structure-only routes (status, env info, schema and diff) are unchanged. Scripts that called these routes without the cookie must open the Studio from its launch link
- `POST /api/pipeline/escalations/resolve` requires the `seen` stamp from `GET /api/pipeline/escalations`. A missing or empty stamp gives `400 VALIDATION_ERROR`, and a stamp that no longer matches the escalation gives `409 ESCALATION_CHANGED` and writes nothing. The CLI does not use this route and is unchanged
- Studio uses a neutral gray palette in both themes: surfaces, text, lines, accent, selection and the active nav item have no blue tint. Color appears only on status meaning (pass, fail, review, warning). Layout, spacing and type are unchanged. See [Studio design system](studio/docs/design-system.md)
- A redesign (Preserve or Overhaul) starts with a clickable HTML mockup of the main screen, which the owner approves before the UI spec is written from it. The first milestone ships one complete screen, and the tests that lock the old look are listed with `--retires-tests` before the build. Workers settle small spacing, alignment and grouping gaps themselves and name them in their report; gaps in behavior, data, navigation or copy still escalate. New features in an existing design keep the current steps (#107)

### Fixes

- Studio showed "Couldn't load the project" in every browser when one lesson or plan change waiting for review had a long stamp. Studio now loads it, and an approval still reaches Core with the full stamp; the host terminal names a failed snapshot once, without project text
- Studio host keeps the proof artifact kind (screenshot, recording, requests or console) instead of labelling every artifact as a screenshot
- Studio live: an escalation decision is checked against the record the owner saw. If the escalation changed, the decision is refused with 409 and the owner is asked to review it again. Before, a decision could apply to a proposal the owner had not read
- Studio live: owners can again decide stale manual criteria. Core's proofs route adds an optional `manualReview` flag (Studio API 1.2.0), so a manual criterion stays reviewable after its target changes. Automated stale checks ask for a rerun, and decided criteria stay read-only. An older Core without the flag keeps pending reviews and never guesses a stale manual one
- Studio live: task evidence and decisions are shown only in a connected Studio that can make changes. A panel that loses connection or that ability stops offering decisions and explains why. On reconnect it fetches current evidence before another submission. The host refuses proof metadata to an expired owner session. Nothing is replayed automatically
- Studio live: **Up next** opens Tasks on the active milestone with the Queued filter. **Blocked tasks** opens all milestones filtered to Blocked, so a blocker outside the active milestone is reachable. Normal Tasks navigation, progress counts, search and task details keep the chosen milestone, filter and query
- Studio live: finished runs stay in task details and Activity with their recorded task, role, model, effort, result and time. A stopped run is not shown as working or checking, does not count toward active totals, and is not called successful unless its result says so. Criterion verdicts appear in Activity and task history with the recorded pass or fail and the actor when one was recorded. A missing actor shows as unknown
- Studio live: a finished run with no recorded role shows **Role not reported** instead of `worker`. A main lane is still shown as the PM
- `nativ dev status` reports a published plugin bundle as `bundle (published)`, even though the bundle contains the shim text. `nativ dev link` after a plugin update saves that bundle as `.release` and writes the shim, instead of failing with "is a shim" (#54)
- A command run in a completed task's worktree is denied with a reason that names that task, says it is completed, and says a follow-up needs a new or reopened task. The reason never names another task's worktree. An agent whose environment names a completed task owns no worktree (#52)
- Firestore is an optional install. A plain `npm i -g @njeybe/nativ` no longer runs the protobufjs install script. A Firestore connection without the driver stops with a message that names the install command. See [installation](docs/installation.md) (#55)
- `nativ worktree merge` refuses without `--force` when nativ has no record of a passing check for the task. This includes a task completed before 3.9.0, and a skipped check is recorded as accepted. It also refuses when the worktree's commit or any file changed after the check, including files outside the task's targets. Files the check wrote itself do not count (#56, #59)
- `nativ worktree merge` refuses without `--force` when the plan cannot be read, or when nativ cannot read the worktree's commit
- `nativ task complete` works in a folder without git and in a git repository with no commit. The check runs and no verified record is written (#58)
- Folder links left untracked in a worktree no longer make `task complete` or `worktree merge` fail with `EISDIR` for a task with no target files. The same fix covers `nativ milestone archive` and full-suite checks, which failed with `EISDIR` in a project with an untracked folder link, as in 3.8.2 (#57)
- Job pruning keeps each task's newest verified record, so a merge still finds it after more than 50 later finished jobs
- Lesson mining keeps one candidate per fingerprint. New evidence for a candidate that is already drafted joins that candidate, and a candidate that already has a proposed or approved lesson is not drafted again, so no model call is made for it. A store written by 3.8.2 that holds duplicate candidates collapses to one per id on the next load. Existing duplicate lessons are not changed; approve or reject them as before (#61)
- Studio's escalation list sorts newest first by timestamp, then by id with numbers compared as numbers, so `esc-10` comes before `esc-9` when both were filed in the same millisecond. The order no longer depends on which command wrote the escalation (#60)
- `nativ decide` on a lesson needs only `--source`, `--risk` and `--reason`. `--goal` and `--serves` are optional for a lesson, and when given they are still checked. A lesson approved under an active lesson delegation no longer fails after a release, when the plan agreement covers only archived milestones. Plan changes, style decisions and escalations still need all five fields (#62)
- `nativ studio` and `nativ db ui` clean up when the terminal closes (SIGHUP), as they do on Ctrl+C. A Studio host that does not stop within the grace period is force-killed, and a second Ctrl+C force-kills it at once. Before, a closed terminal ended nativ without its cleanup, so agent runs it had started were not stopped, and a frozen host kept nativ and both ports open
- The Studio's first dashboard no longer waits for the provider check. Role settings are read without it, and an owner's first snapshot waits at most one second for the model list. While the list is still being checked, Models says "Checking which models are available."; with no roles it keeps "No available models."
- Journey logs keep the `[redacted]` marker whole when a secret is very short. Before, a short value such as `dac` could change markers already inserted, so `tok abcdef` became a damaged marker. No secret value was exposed (#77)
- A task completed with an open question no longer keeps the question, and the stop hook no longer tells the project manager a worker is waiting for a completed or dropped task. An unfinished task's question still sends it back

## 3.8.2 - 2026-12-19

### Fixes

- `nativ db diff --target contract` accepts a composite foreign key (`columns` plus a `references` string such as `quests(id, mode)`) and compares it as one key. A foreign key in neither shape is reported as unsupported by table name instead of crashing (#24)
- `nativ init` gives the starter task the check `git diff --check` when no ecosystem is detected, instead of `npm test`, which cannot pass there (#39)
- A plan change that is applied closes the task's older pending changes as rejected, with the reason `superseded by <id>`. This covers an approved proposal and an architect plan edit. Changes to other tasks and later changes are not touched (#40)
- The task gate marks a task's new, untracked target files as intent-to-add before it runs the check, in the worktree and in the isolated clean copy, so checks that list tracked files see them. Other untracked files are not added, and `worktree merge` commits the same files as before (#41)
- The archive-integration, fragmented-env and gate-job suites are hardened against the likely causes of their full-suite load failures: a shared nativ home, a freed port another suite could reuse, and a plan file read while it was being written. The failures now print what happened. These causes were not reproduced (#42)
- The static guard denies an agent's `git push` of a version tag (`v<digit>`, `refs/tags/...`), of `--tags` and of `--follow-tags`, alone or in a chain. The reason names `nativ release publish`. Branch pushes and local tags stay allowed (#43)
- Plan edits record the model set for the architect or PM role in settings as the decider, instead of `unknown`. `unknown` stays when no model is set for the role (#44)
- `nativ task add` warns when a check has a backtick or `$(` inside double quotes, and suggests single quotes (#45)
- `nativ plan agree --help 2>&1` is read as help, like `--help` alone. A redirect never turns an owner-only command into help (#46)
- `nativ decide --help` names the format of `--goal`, `--serves` and `--source`, with examples and the five source forms (#47)
- The state-folder guard denies a `${NATIV_HOME=...}` or `${NATIV_HOME:=...}` assignment. Issue #48 stays open: a command whose text names a `NATIV_HOME` assignment, including in a note, is still denied, as in 3.8.1
- `npm run release-check` runs the installed `nativ.cmd` from the prefix folder on Windows. Linux and macOS are unchanged (#49)
- Every rendered agent directive says to read an owner-only command's help with `nativ <group> help <verb>`, and the static guard's deny reason gives the same route. The deny rules in Claude Code are unchanged (#51)

### Docs

- The README's terminal demo and architecture diagram are redrawn in one style: flat colors, outlined containers and one icon set, in light and dark. The architecture diagram shows the state folder for Linux, macOS and Windows, and its text is at least 12 px at GitHub's README width
- `docs/how-it-works.md` lists the state folder path for Linux, macOS and Windows

## 3.8.1 - 2026-12-19

### Features

- `nativ finding list` marks an open finding whose fix task is completed as `fixed-by:<task-id>` (`fixedBy` in `--json`). The fix task may be live or in an archived milestone. The list ends with a line that counts these findings and names `nativ finding answer`. Nothing is answered automatically
- A task whose `fixes` list leads to an agreed task counts as agreed for `nativ decide`, following up to 5 links. Its files must still fall inside the goal's areas
- `npm run release-check` is for maintainers. It runs the build, the full suite (skipped with `--quick`), the plugin sync, the bundle and path checks, then installs the packed tarball in a temporary prefix and runs a short session with it

### Fixes

- `nativ release prepare` keeps an existing `## Unreleased` section as written. It renames the section to the version heading, adds no release-plan lines, and says that it kept the section
- `nativ review` waits for a review that is already running, then reviews the records that still wait. If the wait gives up, it says the run was skipped and lists the records still waiting. It prints "Nothing to review." only when no record waits
- `nativ finding list` still lists every finding when an archive file is missing or unreadable. It prints one warning on stderr for each such archive

### Docs

- The README now has eight parts: header and badges, demo, features, quick start, usage and configuration, limitations and non-goals, support, and license. It shows a terminal demo and an architecture diagram, and the details moved to `docs/how-it-works.md`, `docs/configuration.md` and `docs/installation.md`

## 3.8.0 - 2026-12-19

### Features

- `nativ delegate grant [--until <time>] [--scope <list>] [-y] [--json]` is for the owner only, in a terminal. It lets the project manager decide held items for a set time. `--until` takes a duration (`90m`, `24h`, `3d`) or a date; the default is 24 hours and the maximum is 14 days. Scopes are `plan-change`, `lesson` and `release-blocked-task`, all by default. Agents and runs without a terminal are refused
- `nativ delegate revoke [-y]` ends the delegation now, and `nativ delegate status [--json]` shows whether one is active and until when
- While a delegation is active, the project manager may use `nativ decide` on a held plan change or a held lesson, and may release a task blocked after 3 attempts. Each such decision names the delegation in the review digest and can be undone like any other. Publishing a release, destructive database changes, credentials, forgetting state and restoring project manager rights never use the delegation
- `nativ status` and the project manager's session context show an active delegation and when it ends. Neither shows one after it expires or is revoked
- `nativ escalation settle <escId> --release` also moves the escalated task from blocked back to pending
- `nativ review` reviews again an item held with reason `unclear-answer` or `reviewer-failed`, and a readable answer settles it. Without a delegation the project manager still cannot decide any held item

### Fixes

- `nativ release prepare` renames an existing `## Unreleased` section to the version heading instead of adding a second section above it
- `nativ unsetup` also removes the nativ hook entries for Codex, Cursor, OpenCode, Gemini and Antigravity, and keeps your own hook entries
- `nativ dev link` keeps an existing bundle backup (`nativ.mjs.release`). `nativ dev status` reports a link to the clone even when the file has no nativ mark
- The hook reads a quoted value after `--accept` and `-d` in `nativ task add` as prose, as it already did for `--title` and `--description`
- `nativ task show` reads an archived task when the project's state is kept outside the repository
- Studio → Models: the provider action buttons line up across each row, also when a subtitle or an access message wraps

## 3.7.0 - 2026-12-17

### Features

- `nativ settings set <key> <value>` is for the owner only. It sets `roles.<role>.provider`, `roles.<role>.model`, `roles.<role>.effort`, `checks.project` (a JSON array or a comma list), `routing.allowStrongerModel` and `routing.auto`. A value the settings schema rejects leaves the file unchanged. It prints the old and new value. Agents and runs without a terminal are refused
- `nativ models set <role> --provider <id> --model <id> --effort <level>` makes the same owner-only write for one role. `--suggested` applies the pick `nativ models suggest` gives that role, and says so when there is no pick
- `nativ task add` suggests a size (`simple`, `standard` or `complex`) from facts when no `--complexity` is given, with the reasons. A size you give is kept, and the suggestion is shown beside it. `nativ task show` prints the size and its reasons
- Routing from results, in shadow mode first: `nativ task next` records one `routing_shadow` event per task, with the model the scorecard would pick next to the model used. `nativ scorecard` has a Routing section that compares them. `routing.auto` (default `false`) lets the pick replace `recommendedModel`, but only when the provider lists the model and it is not locked. A null, locked or unknown pick leaves the model as it was
- `nativ learn retire <id> [--note]` is for the owner only, and agents and runs without a terminal are refused. A retired lesson is no longer attached to tasks and stays listed with its status. `learn list` and the review digest show retire candidates: an approved lesson with no measured gain after 8 deliveries, or one whose files no longer exist. Retire has no undo in the digest; approving the lesson again restores it
- Owner decision profile, in shadow mode: each new plan change proposal gets a predicted approve or reject, from past owner decisions on similar items, recorded in `owner_shadow.jsonl`. No prediction is made with fewer than 5 similar decisions. When you decide, the actual decision is added beside it. `nativ scorecard --pm` shows the agreement rate. Nothing acts on a prediction, and lessons are not covered yet
- `evals.judgeEachTask` (default `false`) judges each completed task's diff at the milestone check. `nativ scorecard` shows the mean judge score by role and by model

### Fixes

- `nativ task next` reads code style, spec slices and prior escalations from the project root. With state kept outside the repository they came back empty, so workers got none of them. `task next --json` also prints only JSON on stdout in that layout

## 3.6.1 - 2026-12-16

### Features

- `nativ dev link`, `nativ dev unlink` and `nativ dev status` are for contributors working in a nativ clone. `link` runs `npm link` and points the active Claude plugin's nativ program at the clone's `bin/cli.js`, keeping the bundle as `nativ.mjs.release`. After a plugin update, running `link` again redoes it. `unlink` restores the bundle and runs `npm unlink`. `status` shows whether the `nativ` command, hooks and MCP server run the clone or the published package. Only the project manager may run `link` and `unlink`; `status` is open to every role

### Fixes

- `nativ task add` on a plan with no milestones creates a first milestone and adds the task there. When every milestone is completed, the refusal names `--new-milestone <name>` as the way forward, with `--milestone` and `--fast-path` still listed
- `nativ worktree create` and `nativ worktree merge` refuse an empty task id. `create` also refuses a task id that is not in the plan; `merge` allows an undeclared id only with `--force`
- `nativ task escalate` puts the `Escalated [esc-N]` line first and keeps the task's earlier notes. A task with no notes gets only that line
- The job-worker test no longer fails at random. Its fake worker built the marker path by replacing the first `x` in the whole temp path, and it now joins the id onto the folder. The heartbeat check waits on the condition with a deadline instead of fixed sleeps

## 3.6.0 - 2026-12-16

### Features

- `checks.project` in `.nativ/config.json` is a list of quick commands that `task complete` runs after each task's own check, reported like it. nativ's own setting runs the module-boundary, single-writer (`--strict`) and no-state-literal suites
- `nativ finding answer <findingId> --as accepted|declined --reason-kind settled|mistaken|fixture-change|other` settles a finding. Only the project manager or the owner can run it. `nativ finding list` shows each finding as open, accepted or declined, with its reason kind. Verdict summaries and the milestone check count only open findings
- A worktree task's Bash commands are checked by a best-effort guard. A command whose working directory is outside the task's worktree is denied, and the reason names the `cd` to use. Read-only commands on a short allow-list and `nativ` calls may run anywhere. Each segment of a chain is judged by its own directory, and `( )` and `{ }` groups are followed. `bash -c`, `sh -c`, `eval`, `$( )` and `env -C` are not parsed
- `nativ task next` and `nativ task show` print the worktree path, with the rule to work only inside it, when the task's worktree exists

### Fixes

- `task complete` refuses with `main_checkout_edits` when a worktree task's target files have uncommitted changes in the main checkout. The refusal names the files and the worktree path to move them to. Files already dirty when the task started are not counted. This is the backstop for shell edits the guard does not parse
- `nativ verify` (`--milestone`, `--all`, or by task id) skips dropped tasks and reports them as skipped, in text and `--json`
- `nativ triage --all` lists each escalation it skips and the reason. Escalations still at the project manager stage wait for the project manager to settle them or pass them on
- Override records say what they lifted: `task start --force` the three-attempt block, `task complete --no-verify` the check, `task reclaim --force` the claim hold. `task show` and the evidence pack print whether the gate passed afterwards. Older records show the default for their action
- `nativ milestone archive` no longer prints "Active milestone" with the id of the milestone it just archived
- When setup runs from the bundled plugin, the absolute `nativ` command written into Antigravity and Cursor hook settings, and the fallback command used when `nativ` is not on the PATH, now point at the plugin's own `nativ` program instead of a path outside the plugin
- In a worktree made by `nativ worktree create`, `task complete` no longer refuses every task in `block` mode over the `node_modules` and `.ai` links nativ adds. A link is ignored only when it is a symbolic link or junction. A real `node_modules` folder, or any other file outside `targetFiles`, is still refused

## 3.5.0 - 2026-12-16

### Features

- `task complete` refuses when the task's own changes fall outside its `targetFiles` in `block` mode, and names the files. `warn` mode prints them and completes. The check covers tools without hooks, and it judges only what the task changed since it started. It ignores nativ's own state files and files a previous check run left behind.
- `task start` records the files already changed when a task starts, so leftovers from earlier work do not count as this task's change. A task started before this release falls back to its start commit
- `nativ hook selftest --cli <name>` runs each hook on a sample payload in that tool's format and reports whether it denied a protected write, allowed a target write and recorded an event. Covers Claude Code, Gemini CLI, Codex CLI, Antigravity, Cursor and OpenCode
- `task add` warns when a check cannot catch the change: a TypeScript test file run with plain `node` and no loader, or a task that changes TypeScript while its check neither builds nor type-checks. Warnings only
- CI runs the hook selftest against the bundled plugin and installs the plugin the way users do, and fails when the hook program is missing
- The release guard: `scripts/check-plugin-paths.mjs --bundled` runs in `prepublishOnly` and the release workflow, so a release whose bundle lacks the hook program fails. A plain run still works on a source checkout

### Fixes

- The bundled plugin finds its own CLI for check jobs, the milestone archive and the hook selftest. Before, these paths pointed one folder above the plugin and failed with "Check job stopped without a result"
- Completing a task in a repo with no commits no longer throws; staged and untracked files count as the change
- The plugin bundle test checks only its own writes to `plugin/bin`, so it passes after `npm run bundle-plugin`

## 3.4.0 - 2026-12-16

### Features

- Folders nativ does not manage keep nothing inside them. Before `nativ init`, nativ keeps its notes for such a folder in the nativ home, under `projects/_<slug>-<hash>`, not in a `.nativ/` or `.ai/` folder in the project. `nativ init` moves those notes into the project's state folder by name, never overwriting; a name already there is kept and reported
- `nativ where` says `Mode: not set up` for a folder nativ does not manage, and names the notes folder as kept until init. `nativ where` also says when a git config holds an id registered for another folder, so you can tell a moved folder from a copy
- `nativ doctor` says the folder is not a nativ project yet and to run `nativ init`, and `nativ doctor --fix` creates nothing in such a folder
- `nativ migrate` and `nativ migrate --remove-old` refuse in a folder nativ does not manage, and change nothing. A folder with only a stray `.nativ/` is not migrated; the message points to `nativ init` or `nativ setup`
- `nativ forget` refuses in a folder nativ does not manage, and removes nothing
- `nativ setup` moves a stray `.nativ/` out of the working tree before it plans its changes, by name and without overwriting. Settings in the moved `config.json` are kept, and setup merges into them. `--dry-run` moves nothing and says what it would move
- In a folder nativ does not manage, `nativ setup` saves its settings to the notes folder and writes no `.gitignore` block. In a repo it keeps git quiet through `.git/info/exclude`. A folder without git gets no ignore block and no `.git` folder. A legacy folder with `.ai/` keeps its `.gitignore` block as before
- In a folder nativ does not manage, a PM-only nativ command typed by an agent is refused with a message to run `nativ init` first. No grant is minted, and the hook records no events there
- Git submodules and repos made with `git init --separate-git-dir` resolve to the top of their working folder, so nativ no longer treats them as folders without git
- `--help` and `-h` run on restricted commands for any role, such as `nativ plan approve --help` and `nativ plan edit --help`. Any other argument is still refused
- The verifier agent may take 40 turns instead of 20, as the worker agent does
- The documenter agent lists a milestone's tasks with `nativ_task_list`, then reads each one, and no longer looks for `.ai/` files

### Fixes

- When the signing key cannot be created or read, the PM-only refusal names the cause, such as the path and the error code. It never names the key
- A proposal filed after another command in one shell line (for example `nativ task block X && nativ plan propose ...`) starts the automatic review
- `nativ review` prints plain words for a skipped record, such as "already reviewed", instead of a rule code. The JSON output keeps the codes
- The solo profile description says it blocks writes outside a task's files, not that it only warns

## 3.3.1 - 2026-12-16

### Features

- Codex CLI setup registers nativ's MCP server: `nativ init --cli codex` and `nativ update --cli codex` write a `[mcp_servers.nativ]` table into `.codex/config.toml`, and `nativ setup` does too once `.codex/hooks.json` exists. Writing it leaves every other line alone, and a second run reports unchanged. A definition nativ cannot safely replace (dotted keys or an inline table) is skipped with a warning. Codex loads a project's MCP servers only after the project is trusted. `nativ unsetup` removes nativ's table and its sub-tables, and deletes the file when nothing else is left
- Worker agents may take 40 turns instead of 20, so a worker on a small first task no longer runs out of turns and leaves the task in progress

### Fixes

- The starter master plan's first task is verify-only (empty `targetFiles`), so the gate can complete it on a healthy project. Before, its check refused the completion because the task listed `package.json`
- `nativ init` and `nativ setup` print the Claude plugin install step only when the nativ plugin is not already enabled in the user's Claude settings
- `nativ init` keeps state outside the repo when a stray `.nativ/` folder exists: only `.ai/` counts as in-repo state. Entries of a stray `.nativ/` are moved into the external state without being read; a name already there is kept in place and init names it in a warning
- `nativ plan list` and `nativ learn list` show proposals held for you with their approve command (`nativ plan approve <id>`, `nativ learn approve <id>`), not as waiting for review, which `nativ review` skips
- PM-only commands such as `nativ decide` work on a machine without a system credential store (WSL, or Linux without a Secret Service). The signing key is kept in a `grant.key` file in nativ's state home, created once with owner-only permissions. The key is never printed, and the hooks treat the file as a secret
- `nativ init` and `nativ update` write valid JSON for a project name or verification command that holds a double quote, a backslash or a `$&`-style pattern. Before, the JSON could break and the value could be mangled

## 3.3.0 - 2026-12-15

### Features

- Reviews start without Studio. When an agent files a lesson, a plan change or an escalation through a hooked CLI, the post-tool hook starts `nativ review --auto` in the background: it waits a few seconds so a burst is reviewed in one run, waits for a review already running instead of skipping, and stays out while the queue runs the loop. `review.auto: false` turns it off, as it already did for Studio. Before, proposals waited until someone opened Studio or ran `nativ review`
- Stop checks for Claude Code: a new `nativ hook stop` runs on Stop and SubagentStop. A sub-agent that started a task and is about to stop with it still in progress is sent back once to complete, block or escalate it, or to ask the project manager. The project manager is sent back when a worker waits for its answer, and once for each milestone finished in the last day that is not yet checked and archived. Never twice in a row; sessions the queue or Studio started are left to their runner. Run `nativ update` in projects with Claude project files; the plugin brings it
- `nativ doctor` shows when each tool's nativ hooks last ran (Claude Code, Codex CLI, Gemini CLI, Cursor, OpenCode, Antigravity), read from the activity log, so you can see the hooks really run and not only that they are configured. Hooks that are in place but have not reported a run yet are listed with what to try, such as trusting them with /hooks in Codex. Hook events now record which tool sent them; events recorded by older versions do not

### Fixes

- The Claude Code plugin installs over HTTPS. The 3.2.0 marketplace entry named the repository in its short form, which Claude Code clones over SSH, so installing or updating the plugin failed for anyone without SSH access to GitHub
- `nativ doctor` recognises the Claude Code plugin's MCP server (`plugin:nativ:nativ`), so a plugin install no longer reports a missing nativ MCP server, and a folder Claude Code does not trust yet reads as a setup step instead of a failure
- The README and reference now match how enforcement works: `block` is the default (`warn` in the `prototype` profile), a stored `off` reads as `warn` because the check cannot be switched off, and workers' shell edits of tracked files are checked too. They used to say `warn` was the default and that `off` turned the check off

### Changed

- The owner-inbox hook, which runs after every tool call, skips loading the whole CLI as the scope check does. It takes about 90 ms instead of about 225 ms

## 3.2.0 - 2026-12-15

### Features

- Contract drift check: `nativ contract diff` and the `nativ_contract_diff` MCP tool compare JavaScript and TypeScript routes (Express, Fastify, Hono, Koa router, NestJS, Next.js) with `.ai/api_contracts.json`, and the `ui_specs.md` Component Map with the code
- Contract drift gates at `task complete` (the task's target files), `worktree merge` (the branch's changed files) and the queue's milestone check (the whole project), set by `contractDrift.mode` and `contractDrift.missingRoutes` (both `warn` by default)
- PR evidence pack: `nativ evidence <ids...>` and the `nativ_evidence` MCP tool print, for tasks or milestones, the acceptance criteria, gate runs, overrides, changed files against `targetFiles`, hook blocks, contract drift, verifier findings, escalations and cost as Markdown for a pull request description (`--json`, `--out`, and `--base <ref>` to flag branch files no task targets). Read-only; nativ still never pushes
- Verifier verdict: `nativ verdict <taskId> --result pass|fail` and the `nativ_verdict` MCP tool record the verifier's verdict as a `verdict` event with the round's finding counts; a fail needs a finding filed since the task completed. The verifier agent records one as its last step, and the evidence pack shows it, marked stale when the task completed again afterwards
- File claims across agent CLIs: a successful `nativ task start` from any hooked CLI records the session that started the task (`.nativ/claims.json`), and the write hook refuses another session's writes into that task's target files (`claimed_file`). `task start` warns when target files overlap another in-progress task
- Cursor hooks: `nativ init/update --cli cursor` (or a `cursor` binary on PATH) writes `.cursor/hooks.json` with the scope check, a read check, orientation, activity and inbox. nativ recognises Cursor's payloads whichever file called it (Cursor also runs `.claude/settings.json` hooks), answers in Cursor's format and exits 2 on a deny; `nativ doctor` checks the file. Warp's agent reads the same file
- OpenCode hooks: `nativ init/update --cli opencode` (or an `opencode` binary on PATH) writes `.opencode/plugins/nativ.js`, a V1 plugin that sends each tool call to `nativ hook check` (it throws on a deny, which stops the call) and `nativ hook event`. Covers `write`, `edit`, `apply_patch` (every file in the patch), `bash`, `read`, `task` and the web tools; `nativ doctor` checks the file, and an owner's plugin is never overwritten
- Instruction-file drift: `nativ check instructions` and the `nativ_check_instructions` MCP tool read other tools' rule files (Cursor, Copilot, Windsurf, Cline, Roo, Kiro, Warp, Junie, Aider, Zed, and hand-written `CLAUDE.md`/`GEMINI.md`) and report lines that contradict nativ's rules, drifted copies of `AGENTS.md`, and files that never point at it. `nativ doctor` summarises it; `--exit-code` for CI
- Risk-ranked review: `nativ risk <ids...>` and the `nativ_risk` MCP tool rank the files of tasks or milestones by risk, riskiest first, with the reasons: contract drift, verifier findings, hook blocks, out-of-scope or untargeted changes, skipped or failed gates, missing verdicts, size, and sensitive paths (secrets, auth, migrations, CI, agent hook config). Scores come only from recorded facts and path rules, never a model. The evidence pack carries the ranking in its JSON and opens its Markdown with **Review these first**
- Studio Review opens with **Code to review**: the active milestone's changed files ranked by risk, high and medium first with their reasons, low-risk files folded, and a Diff button that opens the task's diff in the inspector. Served by the read-only `GET /api/pipeline/risk` (`ids` and `base` optional), which uses the same ranking as `nativ risk`
- `task complete` records the task's changed files in its `complete` event before it clears the start commit, so later tools can tell what the task changed

### Fixes

- Studio no longer asks for the runner log of an in-progress task no runner has run (one started by a chat agent), which showed as a 400 in the browser console. It still fetches the log once a run for the task appears
- The Studio inspector's diff no longer lists nativ's own plan, ledger, telemetry and event-log files next to the task's work, for main-tree tasks and agent worktrees alike; it notes how many it left out. Contract, settings and secret files still show
- The `nativ hook check` fast path no longer resets the exit code to 0, so a deny that Cursor and OpenCode read from exit code 2, and the fail-closed path, now take effect. It also reads `--cli <name>` instead of taking the name as the project folder, and `hook context` uses it for the answer format

- The Claude Code plugin's hook matchers now include its own MCP tool names (`mcp__plugin_nativ_nativ__*`), and the activity log links plugin MCP task calls to their task
- `nativ doctor` no longer stops with a stack trace when the system credential store cannot be reached (Linux without a Secret Service, such as WSL, containers or SSH sessions). Each API route reads `unreachable` with the reason and the `NATIV_*_API_KEY` variable to set instead, and the provider chain skips such a route instead of throwing
- The queue's milestone check now shows the verifier the exact `VERDICT` line nativ reads, with the allowed finding kinds and severities, and tells it not to file findings itself. Before, no prompt or guide described that line, so a failing milestone read as "no readable verdict" and lost its findings
- Headless verifier, architect and documenter runs get nativ's own role guide when the project has no `.claude/agents/` file, as in every plugin install, instead of a one-line prompt
- Role models now apply to agents the project manager starts in Claude Code. When it leaves the model out, the hook sets the role's configured model (as the Agent tool's family alias, so a full id such as `claude-sonnet-5-5` becomes `sonnet`) instead of letting the agent inherit the main session's. The delegation check also accepts that alias, where it used to demand a full model id the Agent tool cannot take
- The Claude Code plugin now installs from the `plugin-release` branch, where the release job puts the built bundle. The marketplace used to install the plugin folder from the default branch, which has no `bin/nativ.mjs`, so a fresh install's hooks could not start and, being set to block on failure, blocked every tool call they guard. The install command is unchanged

### Changed

- The README is now a short, plain-language guide: what nativ does, who it is for, a quick start, how it works and how it fits each AI tool. The full reference for every command, setting and guardrail moved unchanged to `docs/reference.md`, together with the detailed role and workflow tables

## 3.1.0 - 2026-12-13

### Features

- State bootstrap: id, register, create folders, copy and moved handling
- Git exclude writer: common-dir aware, idempotent, removes only its own block
- init bootstraps external state first; adds --new-id, --adopt, --legacy-state
- Session-start lines for an unregistered repo and for in-tree state; texts name nativ where
- migrate --auto: dry-run, copy, verify; never removes
- describeStatePath helper in the state module

### Fixes

- Init always writes the gitignore block and never a dangling GEMINI pointer
- Setup and gitignore plan read config and state through the resolver
- Worktree create, resolve and merge in external mode
- task start prints the absolute worktree path
- Register init and migrate flags in the command registry
- Docs checker treats state-folder paths as valid state references in every mode
- Init next-steps text marked as display text so the single-writer baseline holds
- Append-only state list; copy hashes the bytes it read; verify by prefix with tail append
- Active-session detection and warning in dry-run and migrate --auto
- remove-old: preflight, journal, rollback, resume and lock error text
- migrate --remove-old command: resume and rollback report, lock text, final tail sync
- Doctor messages and --fix stay out of the project tree in external mode
- Messages in update, lock-manager, task-complete and harness-integrity name the real state location
- remove-old hides provider files through .git/info/exclude and leaves .gitignore untouched
- remove-old: always move to nativ's trash first, hand off to the OS trash after success; boundary import; tail sync copies a missing log

### Features

- `nativ init` keeps a new project's state outside the repository by default, under the nativ home
- `nativ init --legacy-state` creates the older in-tree `.ai/` layout for a new project
- `nativ init --new-id` and `--adopt --confirm <id>` handle a copied project
- `nativ migrate --auto` runs the dry-run, copy and verify steps and never removes the old folders
- Session start tells an unregistered repository to run `nativ init`, and a project with in-tree state to run `nativ migrate --auto`

### Changes

- In-tree state (`.ai/` and `.nativ/`) keeps working unchanged. Moving it out is still a choice, and `--remove-old` stays a human-only step
- `nativ migrate --remove-old` checks append-only logs by prefix and appends any bytes written after the copy before the move
- `nativ migrate --remove-old` is all or nothing: it rolls back a failed move, and an interrupted run resumes on the next run
- `nativ migrate --remove-old` moves old folders into nativ's own trash on every platform, then hands them to the system trash only after success (best effort)
- `nativ migrate --remove-old` no longer edits `.gitignore`; provider files are hidden through `.git/info/exclude`. Remove the managed `.gitignore` block in a normal commit once the team has migrated

## 3.0.0 - 2026-12-13

### Breaking

- Remove the legacy gemini provider wrapper and its model name
- API providers call with nativ's own key only

### Features

- Event log: schema, append, segments, prune and cursor reader
- Normalise hook payloads and runner tool calls into events
- nativ hook event command on the fast path
- Setup registers the activity hooks
- Plugin hooks include the activity hooks
- Task, gate and violation events
- Runner runs write events through an activity bridge
- Lane fold and task attribution
- Changed files from git per task
- nativ watch terminal view
- Studio activity feed and activity_change frames
- Activity, task changes and run transcript routes
- Studio shell: activity slice, SSE mapping and pulse icon
- Inspector Changes tab for main-tree tasks
- Activity page
- Dropped status in the plan types and a shared settle helper
- Plan-change store: propose, check, decide and apply under locks
- nativ plan propose, approve, reject and list
- Task list, show and status show dropped tasks
- MCP plan-propose tool, dropped filter, and the breaker leaves settled tasks alone
- Deny rules for plan approve and reject; doctor lists waiting plan changes
- Studio session key for human decisions
- Studio plan-change routes, dropped counts and dispatch guard
- Decision Queue rows for plan changes
- Dropped tasks in the Studio task list, inspector and flow
- The gate counts failed checks and blocks the task on the third
- Decider and proposer records on lessons, plan changes and style decisions
- Decision event kind in the activity log
- Plan changes can add target files
- Review digest store
- Review hard rules, packets and rubric
- Agent review run
- Undo of digest entries
- nativ review and nativ digest commands, MCP tools and deny rules
- Tier 1 auto-applied patches go to the digest
- Studio digest and review routes with auto review
- Studio owner decisions: lessons, style, release; key for triage config
- Studio shell: digest and lesson slices, needs-you rules, review count
- Studio Review page
- Home Decision Queue: lesson, style and release rows and the agent review list
- Propose messages, refusal hint and doctor point at agent review
- Style decisions carry decider and review fields and refuse agent deciders on held records
- Tier 1 records the applied value and its classification on escalations
- A style re-scan keeps the decider, review and hold
- Plan changes take an explicit proposer
- Sidebar Review count and the dim pulse tone
- Researcher and documenter agent files
- Setup and the plugin ship six agents
- Validate, role guide and contract slice for documenter tasks
- Role scopes for the researcher and documenter
- Web guard for searches and fetches
- nativ plan edit: architect plan edits recorded in the digest
- nativ escalation resolve recorded in the digest
- Keep the active milestone on --new-milestone; add nativ milestone activate
- Only the architect may run plan edit and escalation resolve
- Plan-change review gives the same answer on every path
- After the web guard: doctor matchers, typed violation rules, path check fallback
- Queue and limit events, paused run lanes
- Limit detection and paused run fields
- Supervisor pauses and resumes runs at a usage limit
- Orchestrator lock, queue state and the task-start refusal
- Milestone branches and merges into the milestone worktree
- Role runs and the milestone check with its fix round
- Documenter step, archive and advance
- Queue loop
- nativ queue start, stop and status
- Stop flag for chat-run agents
- Studio queue routes
- Studio queue control
- Deny writes to the main-checkout copy of a worktree task's files
- Gate timeout from the task or config; a timeout is not a failed attempt
- Set verifyTimeoutMs from task add and MCP; the runner gate uses it
- Tier 1 sends a scope gap to architect review, not to the owner
- Event types for attempt facts, use ids and findings
- Pass rate counts failed checks; runner usage keeps every model
- The gate records attempt facts and test-integrity refusals
- Runner gate writes verify events
- Violations carry use ids and their own lane and task
- nativ finding add and list, MCP finding tool
- fixes link on plan tasks
- Scorecard fold: attribution, attempt classes, cost, quality
- Scorecard rollup file and prune watermark
- Refresh the rollup at prune and archive; ignore it in shared mode
- nativ scorecard and the MCP read tool
- One scorecard line in nativ status
- Studio scorecard routes
- Studio Scorecard page
- Team page First try and Findings columns
- Usage share of the limit window
- Owner pause and keyed runner controls
- Scorecard leaves unstarted tasks out of every group
- Finished tasks without events go to a Not recorded bucket
- Helper lanes take the role, task and model of the lane that spawned them
- New helper lanes are written with helperOf and an inherited role
- Scorecard command and Studio page show Not recorded
- Usage window reuses the scorecard's fresh-token count
- Score tasks carry their completed state, archived tasks included
- nativ queue pause command and pauseRequested on the queue state
- Credit the agent that did the work, not the session that started the task
- Settings schema with every default in one module
- Provider ids, families and roles for every provider
- Provider access check that never reads a secret
- Codex CLI and OpenAI API providers for nativ's own calls
- Gemini CLI and Claude API providers for nativ's own calls
- Register every provider and drop the fixed default models
- Model prices in a data file; an unknown price reads price unknown
- Model discovery from each provider with a cache
- Role model resolver replaces complexity routing
- Locked-model check with its messages and fallback
- nativ models shows providers, models and the role table
- Providers share one process-launch helper
- Antigravity provider id and family
- Antigravity CLI provider adapter
- Antigravity access check without reading secrets
- API key writer for the project's .env
- Start a CLI's own sign-in from nativ
- Connect re-checks access and refreshes models
- Antigravity adapter sends the prompt as stream-json on stdin, and docs record the confirmed CLI facts
- Sign-in waits by polling access, and access checks take an explicit fresh option
- Locked-role check covers roles with no model and says when a sign-in expired
- Model tiers come from family patterns in the data file
- Codex effort levels read the real supported_reasoning_levels field
- Access results say where a key was found, never its value
- System credential store module for nativ's API keys
- One API key resolver: nativ variable, then the system credential store
- Prompt redaction and the native runner use the new key rules
- Access check finds API keys in nativ variables and the credential store only
- Connect saves API keys in the credential store and the .env writer is removed
- nativ models --disconnect removes a saved API key
- Doctor warns once about generic provider keys nativ does not use
- Provider CLI calls and sign-in run without provider keys in their environment
- Credential-read guard classifies shell commands
- hook check and the native tool shell deny credential-store reads
- Notify payloads, telemetry and logs can never carry a secret
- Release workflow publishes to npm with provenance
- Task start records the worktree HEAD as the start commit
- Plan changes can set a task's retiresTests, with undo
- nativ plan edit and plan propose take --retires-tests
- Agent review accepts plan changes that retire tests
- Masking local logs never opens the credential store
- nativ's Claude client sends its key only to Anthropic's own address
- Check commands and the notify command run without nativ's own keys
- The hook guards PowerShell commands the same way as Bash
- Runner defaults come from the role, not a model name
- Timeouts and cooldowns come from settings
- Concurrency, benchmark thresholds and log retention come from settings
- Agent templates carry no model; setup writes it from the role config
- Studio shows the configured triage model
- Doctor reports provider access, locked roles and legacy keys
- Effort levels for models without metadata come from family rules in the data file
- Last hardcoded model ids leave telemetry, benchmark, queue and review; failed API lists show no models
- The credential guard checks quoted text unless it is known data
- Give the synthetic benchmark a priced model again without naming one
- Hook dialects: read and answer Claude Code, Gemini CLI and Codex
- hook check serves every CLI and guards helper models
- hook context serves every CLI
- hook event serves every CLI
- Inbox store for owner messages
- nativ hook inbox delivers owner messages
- Inbox fallback: MCP tool and task start or complete
- Install the inbox hook for Claude Code
- Install nativ hooks for Gemini CLI
- Install nativ hooks for Codex
- Doctor checks nativ hooks on every CLI
- Antigravity hook dialect
- Antigravity sessions map to their task at session start
- Inbox for Antigravity through PreInvocation
- Install nativ hooks into .agents/hooks.json
- Doctor checks Antigravity hooks
- hook event reads the --cli dialect and records Codex exec_command as a shell call
- Claude Code hooks: inbox between steps and --cli claude on every nativ hook
- Antigravity events map by their own names, PreInvocation included
- init and update install hooks for every CLI found on PATH or named with --cli
- nativ init and update offer --cli and detect installed CLIs
- Helper-model guard: tested block deny, telemetry record, hook.ts under 300 lines
- Owner message delivery adds an owner transcript event on every route
- Telemetry records helper-model violations under their own helper_model rule
- Project id in git config, registry, copy and move detection
- State home per OS and NATIV_HOME
- External mode in the resolver; root detection by git top-level and id
- nativ where and nativ forget (human-only)
- migrate --dry-run, --copy, --verify with hash manifest
- migrate --remove-old (human-only), trash, managed .gitignore block removal
- Worktrees outside the tree; no .ai junction
- Credential guard covers state keys; NATIV_HOME forbidden in checks and agent shells
- Static guard stage: deny, allow, ask; fail-closed on deny patterns
- PreToolUse matcher adds reads and nativ MCP tools
- Bundle script for the plugin CLI (output git-ignored)
- Plugin hooks and MCP use ${CLAUDE_PLUGIN_ROOT}
- /nativ:init and nativ_init modes
- setup writes no project files for Claude; prints the plugin install step
- nativ unsetup: remove managed project files after a yes
- User-level deny mirror per O3
- Hooks exit quietly and fast outside registered projects
- init --lite
- task quick
- task next with nothing to do
- validate and doctor in lite mode
- Lite to full by turning parts on
- Pack schema and loader; packs/ shipped
- Five check packs
- Pack detection and checks suggest
- checks try with proof on a clean copy
- Check suggestions in task add, task quick, task next
- Check packs contributor guide
- Safety check: broad allows, bypass, enforcement off
- Safety check: Claude Code plugin hooks present and not disabled
- Safety check: secret coverage by file names
- Safety check: command paths outside the project and install
- Doctor safety group with fixes, excluded from --fix
- Skill discovery (frontmatter only)
- skills task field, task add --skills, plan edit --skills
- Skill map and nativ skills command
- task next reports skills
- Block by default; prototype warns
- plan agree (human-only) and agreement record
- Caller identity from payload and hook environment
- Signed grants: mint in hook, consume once
- Approval matrix with no-self-approval and no-loosening rules
- nativ decide and nativ_decide; PM decider; digest and undo
- Static guard: PM-only verbs for the PM, human-only verbs for nobody
- task ask and task answer; answers store
- Queue: question wait, PM run, worker resume
- Escalations to the PM first; escalation settle
- Past answers in task next
- Goal ids and file areas in the plan agreement
- Critical list; decision cards must name an item and are PM-only
- Structured decide fields, their checks, and hard pre-checks
- task answer --source
- Delegation check on the Agent tool
- Drift budget
- PM score: approval rate, speed, sameness, outcomes; daily digest section
- Canaries and suspension of PM approval rights
- Architect review of PM proposals; can block, PM cannot overrule
- Error codes in VerifyData; lesson fingerprint
- Lesson candidate store, caps, expiry
- Lesson miner over events, findings, escalations, answers
- Routing of contract and guardrail lesson candidates
- One drafting call per lesson candidate over threshold
- PM decision on suggested lessons; Studio list
- Lesson delivery record, effect on scorecard, expiry
- Timing events: attempts, runs, waits
- TaskScore.time and group medians
- Show time in scorecard and Studio
- Effort on Doer and in scorecard groups
- Scorecard trends against earlier work
- Eval judge on a different model; task rubric; sample
- Human ratings and judge calibration
- Benchmark includes time, effort, judge
- changeKind field, task add --change, plan edit --change
- release plan: bump and changelog draft
- nativ's own public surface snapshot test; release.breakingCheck setting
- release prepare (PM) and release publish (human)
- Task size warning at task add
- Queue picks tasks with disjoint targetFiles for parallel worktrees
- nativ models suggest: cheapest model passing first try per role and kind
- nativ check quick: per-file pack checks for changed files
- Module map and allowed-edges table as data
- Architecture decision record: modules, layers, owners, phase rules
- Gate runs from a pinned released build during phases 1-2
- The architecture record lists the allowed edges, the owner's choices and the open questions
- The zero-emoji checks allow the plain check mark the approved Review design uses
- Plan check rules as one pure module
- validate --strict runs the plan check
- task add and task start refuse a task the plan check rejects
- Hook blocks shell commands that write into source files
- Gate rejects files in the diff that are not UTF-8
- Harness gaps are filed as findings
- A person can override the plan check from the command line on task add and task start
- Governance files read JSON through the state helper
- Enforcement mode belongs to settings
- State module: path resolver and state catalogue, legacy mode only
- State catalogue: add the names the routing tasks need
- Config readers and setup write through the settings module
- Provider state has one writer
- Init and update seed the project through the owners
- The benchmark writes its sandbox through the owners
- Style and contract undo register through the contracts module
- Command record types, CLI builder and the db/queue/runs/mcp group
- Studio palette's named commands come from the command policy
- MCP project tools stop calling commands (init, status, validate, doctor, bench)
- MCP db and contracts tools call their part entries (db status, inspect, diff, test-gen, propose-patch)
- MCP queue, triage and worktree tools call the execution entry
- Part registry and parts setting
- Part gate for commands and MCP tools
- nativ parts command and doctor parts report
- Session context and playbook omit parts that are off
- Database drivers load only when used, with a clear message when missing
- nativ parts is reachable from the CLI and nativ studio honours the studio part
- Doctor passes the style check into the harness check, so the core stops reading the style store
- nativ parts on writes only that part's missing template files
- Role guides for a part are written by their owner, project-seed
- Add `nativ test timings` to show the last run's timings
- Run suites in a bounded parallel pool with whole buffered output
- Show the parallel wall time next to the last serial time
- Add `nativ job` commands: run, status, wait and list
- Task complete runs a full-suite check as a background job
- MCP and CLI complete return a job id quickly and can wait
- Milestone archive runs its regression suite as a background job
- Add `nativ release classify` to set change kinds on completed and archived tasks

### Fixes

- Runner settings carry the enforcement hook when the worktree has no project settings
- Use the real worktree folder name in the normaliser and git changes
- Chat spawns are recorded once, from PreToolUse
- Hook-written events skip runner runs and follow the air-gap caps
- nativ watch keeps its plan fresh, survives read errors and filters by lane task
- Task lifecycle refuses dropped tasks and settles milestones
- Diffs over the git buffer limit are truncated, not errors
- Studio model carries drop details and leaves dropped tasks out of milestone counts
- task escalate refuses a dropped task
- A person's release resets the attempt count on every path
- Tier 1 digest entries never mistake a read error for a missing path
- Restore rules lost in the m27 directive trims
- The architect-verb guard sees through flags, wrappers and Windows paths
- Undo of a plan edit that combines release with deps or files reverts all of it
- Web guard reports its own failures; H9 holds on the architect's direct paths
- The queue fails loudly when a run has no milestone id
- A check that dies before any test runs does not use up an attempt
- Main-session violations are not charged to a task the session touched
- Scorecard groups keep the recorded doer of archived tasks
- Unknown prices stay unknown all the way to the screens
- Access check finds installed CLIs for real and providers report a missing model distinctly
- API providers report a missing model as NO_MODEL and the legacy gemini default is gone
- A slow Antigravity probe is not reported as signed out
- Sign-in stops the CLI once connected
- A failed API-key connect leaves .env and the access cache as they were
- Model lists say why they fell back, keep only chat models, and show real effort levels
- Codex models show their effort levels, and Claude Code's known list is not reported as an error
- A broken credential store is reported, not treated as signed out
- Approving a plan change keeps the previous retired-tests list for undo
- A connect that crashes puts the previous key back
- Scorecard keeps a missing role or model as empty, not as the words unknown
- Scorecard fold tidy-up and a guard that no group is named unknown
- Access cache has one owner: connect restores it through access.ts
- CLIs without a model list are not reported as errors, and the OpenAI API list keeps chat models only
- Studio top strip shows the active milestone, not an old fast-path one
- A worker the queue resumes can complete its task
- Key messages only name ways to set a key that exist
- The credential guard stops common accidental key prints and ignores quoted text
- The architect-only check sees through common PowerShell wrappers
- Milestone verifier refuses a provider it cannot run
- Native dispatch cannot start one task twice and keeps the role's effort
- A milestone held by a setting says so in the notification
- The wait after a usage limit comes from settings
- Studio keeps running when a setting is invalid
- Doctor's access check leaves provider state untouched
- Credential guard stops blocking harmless heredocs and says which rule matched
- nativ update recognises a directive file that matches any template version nativ shipped
- hook check keeps the tool-use id and the CLI's own tool name in activity events
- Antigravity hooks use an absolute nativ command path, and doctor checks it
- The inbox fallback reads messages posted under the agent's lane id
- Inbox fallback matches the agent by its exact stored key, not a file-name suffix
- Inbox store drops the unreleased old file format and skips unreadable files
- Inbox writes refuse to overwrite a file they could not read
- Directive delivery test matches the template again
- Resolving an escalation with release keeps the task notes
- Plan check: allow-list lines at line start and no refusal for tests a dependency changes
- Listing transcripts for a missing folder returns nothing
- Contract undo refuses on drift before looking for the contracts handler
- Every optional part's commands and MCP tools stop when the part is off
- Missing-driver message only when the driver package itself is missing
- Job-run full-suite checks keep isolation, diagnosis, code-shape and encoding checks
- Release plan counts tasks by completion time or archive time, with no per-task git
- A queued check job keeps its heartbeat while it waits for its turn

### Added

- **LLM judge and human ratings.** `nativ eval judge [targetDir] [--rate <fraction>]` judges a sample of finished tasks (default 0.2) against a task rubric, using a model from a different provider or family than the task's doer. If none differs, the task reads "not measured". Results go to the judgements file in nativ's state folder. The judge never affects completion and never turns on paid overage. `nativ eval rate <taskId> <1-5> [--note]` is human only (interactive terminal): it stores your rating and the calibration counts only ratings paired with a judge score.
- **Judge agreement on the scorecard.** `nativ scorecard` prints the mean difference and rank correlation between your ratings and the judge, or "judge uncalibrated" below 10 ratings. `--json` carries the same fields.
- **Scorecard trends.** `nativ scorecard` prints, per group, the first-try change against the 5 tasks before the last 5, or "too few tasks" when the benchmarks guard applies.
- **Benchmark effort and judge score.** `nativ bench` reports the worker's configured effort and the mean judge score, each "not measured" when unknown.
- **Effort recorded per run.** Worker runs and workers started from a chat session record the role's configured effort on their activity lane when one is set. `nativ scorecard --by effort` groups runs by the effort they were sent with. Runs without a recorded effort group as unknown.
- **Time per task.** nativ records when each check attempt runs (`nativ task complete` and the runner), when a worker waits for a question to be answered, and when a decision card waits for you. Each task then gets a wall time, an active time (wall time minus checks and waits) and the time spent in checks, PM questions and your decisions. A task with no timing events shows "not measured", never zero. The events stay in `.nativ/events/` like the rest of the activity log.
- **Scorecard time.** `nativ scorecard` shows the median wall and active time per group and the time breakdown for each task in `--task <id>`. The Studio Scorecard API carries the same time, and the Studio benchmarks summary shows a median wall time per row. Rows that share a display name show the median of their values.
- **Decision waits need a link.** `nativ card open --proposal <id> --task <taskId>` links a card to its proposal and task, so its wait can be paired when you decide it. A card opened without both options records no wait.
- **Claude Code plugin.** The plugin runs the nativ CLI from its own folder (`node "${CLAUDE_PLUGIN_ROOT}/bin/nativ.mjs"` in its hooks and MCP config). Install it once with the plugin step that `nativ init` prints.
- **`/nativ:init` plugin command.** Asks for lite or full, then runs the `nativ_init` MCP tool with that mode.
- **`nativ init --lite`.** Sets up state only: an empty plan, with no contracts or role guides.
- **`nativ unsetup`** (human only, interactive) shows a plan, requires a typed `yes`, and removes only the Claude project files nativ wrote and you have not edited.
- **Secret files in every project.** The hook denies reads of `.env`, `.env.*` (except `.env.example`), `*.pem` and `*.key` through the read tools and common shell readers, and denies writes to them outside a project.
- **Deny-rule offer.** `nativ init` and `nativ setup` offer, at an interactive terminal only, to add the secret-file deny rules to your user-level Claude settings. They write only on an exact `yes`.
- **Project state outside the repository.** A project with no in-tree `.ai/` and `.nativ/` can keep its state in the nativ home: `NATIV_HOME` if set, else `%LOCALAPPDATA%\nativ` on Windows, `~/Library/Application Support/nativ` on macOS, or `$XDG_DATA_HOME/nativ` (or `$HOME/.local/share/nativ`) on Linux. Each project gets an id `<slug>-<8 hex>` in `nativ.projectId` in its git config, and a registry in the home tells new, same, moved and copied folders apart. A copy is refused as a second project. In-tree state still wins when it exists. See the README section "Where project state lives".
- **`nativ where [--json]`** shows where the state lives, its size and its mode.
- **`nativ migrate --dry-run | --copy | --verify`** lists the files and any blockers, copies the state with a SHA-256 manifest (nothing is deleted), and re-hashes both sides. `migrate` refuses while a task, worktree, queue or Studio is running.
- **`nativ migrate --remove-old`** (human only, interactive) re-verifies the copy, requires typing exactly `yes`, and moves the old in-repository folders to the system trash on macOS and Linux. On Windows, or when no trash is available, they go to `<home>/trash/<id>/<timestamp>/`. Nothing is deleted outright, and only nativ's managed `.gitignore` block is removed.
- **`nativ forget`** (human only, interactive) removes the external state, the worktrees folder and the registry entry after you type the project id. Your working tree is not touched.
- **Guards for external state.** Writes to the external state folder follow the same rules as in-tree writes: contracts and plans ask for the architect, other roles are denied or asked, and settings are denied for all. Credential files there are denied for every role. The hook now checks Read, Grep and Glob (and the read tools of Gemini CLI and Antigravity). Plans, check commands and agent shells cannot set `NATIV_HOME`.
- **Optional parts.** Nine parts can be left out of a project: `contracts`, `db`, `studio`, `queue`, `roles`, `review`, `design`, `style` and `evals`. The core cannot be switched off. `nativ parts [list|on <part>|off <part>] [--json]` shows and changes the `parts` key in `.nativ/config.json`; a project without the key keeps every part on. `on` writes only that part's missing template files and never overwrites; `off` changes only the list. A command of a part that is off prints how to turn it on and exits 1. See the `nativ parts` section of the README.
- **Hooks on every CLI.** Hooks for Gemini CLI, Codex CLI and Antigravity sit beside Claude Code's: `nativ hook check|context|event|inbox` take `--cli claude|gemini|codex|antigravity`, otherwise the CLI is read from the payload. `nativ init` and `nativ update` install them for each CLI found on PATH or named with a repeatable `--cli`, writing only nativ's own entries to each CLI's settings file. The same scope, stop, web and credential rules run on every CLI. The permission deny list stays in Claude Code's settings. A broken payload fails open.
- **Plan check.** Five rules run on a task before it starts: tests a check runs are in the task's scope or created by a dependency; checks that run `dist/` build first; cited spec anchors exist; protected spec sections (marked `<!-- nativ:protected -->`, with `- Forbidden: <phrase>` lines) are not contradicted; and `Allow:` lines cite an existing anchor. `nativ validate --strict` reports the findings. `nativ task add` and `nativ task start` refuse a task the check rejects; a person at a terminal can override with `--skip-plan-check`.
- **Shell-write guard.** The hook blocks worker shell commands that write into git-tracked files: `sed -i`, `perl -i`, inline `node` or `python` writes, and redirects or `tee` into tracked files. Formatters and builds are allowed. It follows the enforcement mode.
- **UTF-8 gate.** `task complete` fails a task when a changed target file is not valid UTF-8.
- **`harness-gap` finding kind.** The verifier can file gaps in nativ itself, found mid-milestone, as a separate kind of finding.
- **Known test failures.** The test runner reads `tests/known-failures.json`: listed suites may fail, any new failure fails the run, and a listed suite that passes must be removed from the list.
- **Owner inbox.** Messages waiting for an agent are delivered between steps through the hooks (Claude Code, Gemini, Codex and Antigravity), with the `nativ_inbox` MCP tool and printing on `nativ task start` and `nativ task complete` as fallbacks. Each message is delivered once.
- **Doctor checks each CLI's hooks.** `nativ doctor` checks the hooks of each installed CLI and gives plain-word fixes (`nativ update --cli <name>`), the Codex trust step, and a note that it cannot confirm Gemini runs its hooks.
- **Queue runner.** `nativ queue start [--detach] [--concurrency <n>] [--engine <engine>]` runs the plan in the background: parallel workers, each finished task merged into a milestone branch `nativ/<milestoneId>`, then the milestone check, the documenter and the archive, then the next milestone. `nativ queue stop [--now]` and `nativ queue status [--json]` control it. You merge a milestone branch yourself with `git merge`. A usage-limit pause resumes at the reset time and is not a failed attempt. `nativ stop [--task <id>] [--clear]` asks chat agents to stop; queue workers ignore it. Settings live under `queue` in `.nativ/config.json`. See `docs/queue.md`.
- **Agent review and the review digest.** Proposed lessons, plan changes (including the new `nativ plan propose --add-files`, up to three files), style decisions and escalations without a patch are decided by another agent through `nativ review` (MCP `nativ_review`). The decider is a fresh, tool-less model call started by nativ, never the proposer's role. Unsure or failed answers wait for you. Every applied decision goes to the review digest: `nativ digest` lists it, the Studio Review page shows it, and `nativ digest undo <id>` reverts it for 30 days (you only). `review.auto: false` in `.nativ/config.json` turns off automatic reviews in the Studio. Releasing a task blocked after three failed checks, destructive database changes, credentials and held reviews stay with you.
- **Gate counts failed checks.** `task complete` blocks the task itself after the third failed check in a row, with the reason "Verification failed after 3 attempts (gate)". Only you release it.
- **Agent activity log.** Hooks, the runner and the task commands record what agents did in `.nativ/events/`, one JSONL segment per UTC day, kept for 14 days or 100 MB. It holds structure only: tool names, project-relative paths, line counts, task ids, exit codes, durations, token counts and model ids. It never holds file contents, command arguments, tool output, prompts or reasons. It is never shared: hidden mode ignores `.nativ/`, and shared mode lists `/.nativ/events/` in the ignore block.
- **New Claude Code hooks.** `nativ setup` registers PostToolUse, SubagentStart and SubagentStop hooks that call `nativ hook event` in the background, so agents do not wait for them. PreToolUse also matches `Agent` and `Task` to record subagent spawns. Rerun `nativ setup` in each project so its `.claude/settings.json` gains them. An older global `nativ` without `hook event` records nothing, and agents are not affected.
- **`nativ watch [targetDir]`.** A live view for a split pane next to your chat: one row per agent with its task, status, last action, files and tokens, plus the latest events. Options: `--plain`, `--json`, `--task <id>` and `--window <minutes>` (1 to 1440, default 30). It works with no Studio running.
- **Plan changes.** Agents can ask for a change to a task instead of getting stuck or editing `.ai/master_plan.json` by hand: `nativ plan propose <taskId> --reason "<why>"` with `--add-deps`, `--remove-deps`, `--notes`, `--release` (blocked to pending) or `--drop [--replaced-by <id>]`. The MCP tool `nativ_plan_propose` does the same. Every change is checked when filed and again when approved, against the live plan. You decide with `nativ plan approve <id>` or `nativ plan reject <id>`, which run only in an interactive terminal, and `nativ plan list [--status proposed|approved|rejected] [--task <id>] [--json]` shows the queue. A dropped task is final: it is never picked, never satisfies a dependency and is left out of progress totals. Dropping a task others depend on rewires them to the replacement, shown before you approve. `nativ doctor` reports changes waiting for approval.
- **Studio Activity page.** Sits in the Now group between Home and Tasks. It shows one lane per agent seen recently, window chips for 30 minutes, 2 hours and Today, and a live feed. Buttons open a run's console or transcript, or a task's changes, in the inspector. For a chat-run task without a worktree, changes are counted since the task started, which can include your own edits.
- **Researcher and documenter roles.** The researcher is a Claude Code agent that answers one outside question and returns a sourced report; it never edits. The documenter is a task role, set by `roles.documenter`, that updates README, CHANGELOG and `docs/` after a milestone check passes, and its writes must be doc paths.
- **Web guard.** The hook checks every web search and fetch, in every mode, for secrets, long text, project names, paths and private hosts. It catches mechanical leaks only: not paraphrase, names under 4 characters or untracked paths. `"webGuard": "off"` in `.nativ/config.json` turns it off.
- **Architect edits in the digest.** `nativ plan edit` and `nativ escalation resolve` are recorded in the review digest with `nativ digest undo`. The Claude Code hook denies both to every agent except the architect; this covers Claude Code agents only.
- **`nativ milestone activate <id>`** makes an open milestone the one new tasks join.
- **Owner pause.** `nativ queue pause` holds the running queue: active runs finish and nothing new starts. `nativ queue pause --resume` clears it, and `--json` is available. `POST /api/pipeline/queue/pause` does the same in the Studio. See `docs/queue.md`.
- **Usage share.** `GET /api/pipeline/usage` reports the fresh tokens spent in the current limit window as a share of the observed limit. With no limit hit observed yet, the share is not measured and reads `null`.
- **Settings in `.nativ/config.json`.** Each role (`architect`, `pm`, `worker`, `verifier`, `explorer`, `documenter`, `researcher`, `triage`) has `roles.<role>` with `provider`, `model` and `effort`. An unset model means the CLI uses its own default; an API route fails with a "No model set" error naming the setting. An invalid value fails with a message naming the key. The older `providers` and `models` keys still feed these settings.
- **Seven provider routes in four families.** Claude (`claude-cli`, `claude-api`), OpenAI (`codex-cli`, `openai-api`), Gemini (`gemini-cli`, `gemini-api`) and Antigravity (`antigravity-cli`). See `docs/provider-clis.md`.
- **`nativ models [--refresh] [--json]`.** Shows each provider's access, its models with effort levels and tier, where an API key was found (variable name and source, never the value), and each role's model with any problem.
- **Access check per provider.** Connected, signed out, sign-in expired, not installed, or could not be checked. It never reads a secret.
- **Model discovery.** Live lists per route, with hidden Codex models left out, Gemini API lists limited to models that generate content, and a 24-hour cache that `--refresh` bypasses.
- **Model tiers from family rules** in `data/model-prices.json`, overridable in `.nativ/model-prices.json`. Tiers are used only by the optional `routing.allowStrongerModel`.
- **Locked-model messages** name the role and suggest a fallback. The suggestion is printed and never applied.
- **Sign-in helper in the provider code.** It starts a CLI's own sign-in and refuses without a person at a terminal, but no command or Studio screen calls it yet.
- **Retiring tests on purpose.** `nativ task add --retires-tests <paths>` and `nativ plan propose <taskId> --retires-tests <paths> --reason "<why>"` file a request for another agent to review. Paths must be under `tests/`. Until it is approved, deleting those test files still fails the test-integrity check. `nativ plan edit <taskId> --retires-tests <paths>` is for the architect and applies at once, recorded in the review digest.
- **`nativ models --disconnect <provider>`.** Removes nativ's saved API key for `claude-api`, `openai-api` or `gemini-api`. You run it in an interactive terminal. It refuses when the key comes from a `NATIV_*` variable, and says to unset that variable.
- **Credential store for nativ's keys.** The API routes can read nativ's own entry in the system credential store: Windows Credential Manager, the macOS Keychain, or the Secret Service on Linux (through `secret-tool`). `nativ models` says where a key was found, never its value. No command or Studio screen saves an entry yet, so you set the `NATIV_` variable for now.
- **Credential guard.** The Claude Code hook denies a Bash or PowerShell command that reads the system credential store or prints nativ's key variables, in every mode. The architect-only commands and the owner's stop flag now cover PowerShell too. Run `nativ setup` or `nativ doctor --fix` to update an existing project's hook matcher. The native runner's shell applies the same check. It matches known commands and variable names, so it is a guard, not a sandbox.
- **Generic key warning in `nativ doctor`.** Names `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` or `GOOGLE_API_KEY` when one is set in the environment or a `.env` file, because nativ does not use it. It gives the name and where it sits, never the value.
- **SECURITY.md.** Says what nativ protects, what it does not, where keys live, and how to report a problem. Releases after 2.10.0 are published from GitHub Actions with `npm publish --provenance`, so `npm audit signatures` can check them.
- **Studio Home as Mission Control.** Home is a set of tiles you can show or hide, and **Customize home** sets the tiles and comfortable or compact density with a live preview.
- **Studio Review with Mark all good.** Approves the low-risk lessons and plan changes in one step, with a 10-minute undo. Held items and everything else stay for a decision.
- **Studio Models and providers.** Each role's provider, model and effort. Models without access are marked "no access", and Save waits until they are changed. Connect starts a CLI's own sign-in. An API key typed in the page is saved in the system credential store, never in the project's `.env`.
- **Studio Transcript.** Filters for messages, tool calls and file changes, a live tail while a run works, and a download of the run's `.jsonl` file.
- **Studio Agents page.** Every agent with its role, provider and model.
- **Pause and sign-in pauses in the Studio.** **Pause all after step** on Home pauses the queue: each running agent stops after its current step and is held, and Run queue resumes them. When a provider's sign-in expires, its agents pause and resume by themselves once sign-in works. The Studio message box delivers a note to one agent before its next step.
- **`nativ task quick <goal>`.** Adds and starts a one-off fast-path task in one step. It needs `--files` and `--check`; without `--check` it prints check commands, taken from a matching check pack when one applies. Tasks it creates carry `origin: "quick"`.
- **Roles part ships six guides.** Architect, documenter, database, backend, frontend and qa-tester. `nativ validate` requires all six when `roles` is on.
- **Turning a part on later.** `nativ parts on <part>` adds that part's template files and leaves the plan and your own files alone, so a lite project can move to full.
- **`nativ check quick [targetDir] [--files a,b] [--json]`.** Runs the per-file checks of matching packs on your changed files, prints pass or fail for each, and exits nonzero on a failure. It never completes a task or writes proof. See [docs/check-packs.md](docs/check-packs.md).
- **`nativ models suggest [targetDir] [--role r] [--kind k] [--json]`.** Advice only: for each role and task kind, the cheapest model whose first-try pass rate meets 80 percent with at least 5 attempts. Rows below the sample floor say "not enough data". It writes nothing and does not route tasks.
- **Size warning at `nativ task add`.** A task with more than 5 target files, or a very broad glob such as `**`, prints a warning to stderr suggesting a split. The task is still added and nothing is blocked.
- **Check packs.** Data-only JSON packs in `packs/` (Node and TypeScript, Python, Go, JavaScript web, Flutter) detect a project type and suggest verification commands. `nativ checks suggest [targetDir] [--files <list>] [--json]` lists them, and `nativ checks try <pack>:<check>` runs one once in a clean copy and records a proof. Suggestions are never applied automatically. See [docs/check-packs.md](docs/check-packs.md) and the README `checks` section.

### Changed

- **Lite projects validate and diagnose cleanly.** `nativ validate` and `nativ doctor` check each file only when the part that ships it is on: `contracts` (`db_schema.json`, `api_contracts.json`), `design` (`ui_specs.md`) and `roles` (role guides).
- **`nativ task next` on an empty plan.** Returns `NO_TASKS` with the commands to add work, and exits 0. With `--json` it returns `{"ready": false, "reason": "NO_TASKS", "next": [...]}`.
- **No Claude project files by default.** `nativ init` and `nativ setup` write no `.mcp.json`, `.claude/` files or `CLAUDE.md` for Claude Code. They print the `/plugin install` step. `--project-files` writes the old layout. Existing project files are left alone.
- **Doctor checks the plugin.** With no Claude project files, `nativ doctor` checks that `nativ@nativ` is enabled in `enabledPlugins`. With project files, it checks and repairs them as before.
- **`nativ update` refreshes only existing files.** It does not add Claude project files to a plugin-only project.
- **Directive from one template.** The session directive and the per-role directive slices come from `templates/AGENTS.md`.
- **Parts in doctor and the playbook.** `nativ doctor` lists parts on and off, also in `--json`, and skips the code-style check when `style` is off. The session context and the project manager playbook leave out sections for parts that are off.
- **Database drivers load on use.** A driver loads only when a database command needs it. A missing one fails with a message that names the driver.
- **Boundary test refuses optional imports.** Core code importing an optional module fails `tests/test-module-boundaries.mjs`, with no baseline entry allowed.
- **Module layout.** Every source file belongs to exactly one of 14 modules, each with a public entry at `src/modules/<name>/index.ts`. Behaviour is unchanged and old import paths still work.
- **Boundary test.** `tests/test-module-boundaries.mjs` fails when a new deep import, forbidden module edge, core-to-optional import or module cycle appears. Existing violations are listed in `docs/architecture/boundary-baseline.json`, which may only shrink. Module cycles went from 7 to 0, and baseline entries from 861 to 726.
- **Style drift check in guards.** The read-only style drift check now lives in the guards module, because the gate depends on it. Recording the style stays in the optional contracts part.
- **Release keeps task notes.** Resolving an escalation with release appends the resolution to the task's notes instead of replacing them.
- **Update refreshes earlier templates.** `nativ update` refreshes directive files that match any template version nativ shipped, not only the current one.
- **Credential guard names its rule.** Each block says which rule fired. A heredoc fed to node, python or another interpreter no longer trips the guard for shell words.
- **Scorecard counts only started work.** A task that never started is left out of every group. Finished tasks with no recorded agent appear in a "Not recorded" line, in the command output and on the Studio Scorecard page, instead of an "unknown" group. A missing model reads "model not recorded".
- **Scorecard credits the doer.** Archived milestones' tasks are scored as completed and keep the agent recorded for them. A helper or sub-agent is credited to the agent that spawned it (role, task and model), so generic agent types no longer appear as their own role. The agent that did the work is credited over the session that only started the task.
- **Unknown prices read as unknown.** A model with no price has a null cost, never `$0`, and sums count unpriced runs.
- **No model names in code.** Every model, effort, timeout, cooldown and threshold comes from `.nativ/config.json` (`roles.<role>`). No model name remains in code, templates or plugin files, and a test enforces it. An unset role model passes no model flag to a CLI route, so the CLI uses its own default, and an API route needs a model ID from your provider. Session-start context shows each role's provider, model and effort, or "provider default". Studio shows the triage model and the active milestone's progress.
- **Doctor reports settings.** `nativ doctor` shows each provider's access, roles locked to a provider without access, and legacy keys (`providers`, `models`, `workerModels`, `review.models`, `queue.checkModel`, `queue.fixModel`) with their replacements. It is read-only toward provider state and never prints a key value.
- **Model lists.** A failed API listing shows no models and the error. `claude-cli` and `gemini-cli` have no list command and use the price data without an error. The OpenAI API list keeps chat models only.
- **Roles choose models.** `workerModels` no longer routes tasks by complexity. A task's `recommendedModel` comes from `roles.worker`, or `roles.documenter` for documenter tasks, and is omitted when the role has no model.
- **Owner key on runner controls.** In the Studio, the queue start, stop and pause routes and the task abort route refuse requests without the owner key with `HUMAN_KEY_REQUIRED` (403).
- **nativ's API keys use nativ's own names.** The API routes (`claude-api`, `openai-api`, `gemini-api`) read `NATIV_ANTHROPIC_API_KEY`, `NATIV_OPENAI_API_KEY` or `NATIV_GEMINI_API_KEY` from the environment that runs nativ, then nativ's credential store entry. They no longer read `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY` or a key in `.env`. If an API route worked for you with one of those names, set the matching `NATIV_` variable in your shell profile or CI settings. A `.env` file is not read for it. CLI sign-ins (Claude Code, Codex CLI, Gemini CLI and Antigravity) are unaffected.
- **Agents get no provider keys.** Agents and provider CLIs started by nativ get no provider key variables, including the generic names, and `NATIV_RUNNER_PASS_ENV` cannot pass them. Check commands and the notify command run without nativ's own keys but keep the app's own keys.
- **Claude API client address is fixed.** nativ's Claude API client always calls Anthropic's own address and ignores SDK environment settings that would redirect it or add credentials.
- **Notifications and telemetry mask secrets.** A notification sends a fixed list of fields (`event`, `taskId`, `escalationId`, `summary`, `question`, `options`, `project`, `nextStep`, `at`, `text` and `content`), and each text is masked first. Telemetry masks secrets in the free text it saves.
- **One state resolver and one writer per state file.** Every state file and folder name comes from one catalogue, and one resolver finds their paths. Each state file has one owning module, and only that module writes it. A task worktree uses the main checkout's `.ai/` and `.nativ/`, so all agents share one state. Behaviour is unchanged.
- **Undo goes through the owner of each change.** A review undo of a style or contract change needs the contracts part. Without it, undo refuses with `UNDO_UNAVAILABLE` instead of skipping. A contract that changed since the edit is refused with a drift message before the undo runs.
- **State checks in `npm test`.** One check fails when `src` hard-codes a state path. Another fails when a state file has a second writer; its baseline must stay empty. A third checks that each undo kind has its owner.

- **One role table.** `src/core/roles.ts` lists every role. Guards, settings, providers, setup and
  Studio's Models page read it, and a test fails when a second role list appears.
- **Command registry.** Every CLI command and MCP-only tool is built from `src/commands/registry/`.
  Help text, options and output are unchanged.
- **One command policy.** `src/modules/state/command-policy.ts` drives the human-only deny rules, the
  MCP tool list and the palette.
- **Studio pages from records.** The Studio sidebar and its old-link redirects come from page records.
- **Shared use cases.** CLI and MCP call the same use cases in `src/app/` for tasks, escalations,
  plan edits, milestones, reviews, status, verify, learn, findings and scorecard. The actions they
  call live in `src/tools/`, `src/db/` and `src/runner/`.
- **MCP no longer imports command code.** Shared helpers moved to the modules that own them. The
  boundary baseline went from 711 to 589 entries, with 0 module cycles.

### Fixed

- `nativ parts` no longer crashes on its arguments.
- Plan and project config reads accept a leading byte-order mark, which some Windows editors add.
- A plan read retries briefly while a concurrent write finishes, then reports no plan if the file still cannot be read.
- A project folder that does not exist lists no transcripts instead of failing.
- The project manager playbook stops only for the owner's cases. A held review blocks only its own task, and the loop keeps running the rest.
- Dispatched workers in a task worktree now get the enforcement hook even when the worktree has no project settings of its own.
- The Studio can approve escalations only from your own terminal: it holds a session key, and a Studio started by an agent shows the command to copy instead. The same key now guards escalation approvals, which closes a gap where a local agent could approve its own escalation.
- A task run in a worktree records its start commit from that worktree, not from the main checkout.
- Agent review no longer rejects a request to retire tests on a task in progress. An in-progress task can change only its notes, its files and its retired tests.
- `nativ check quick` quotes file names for the shell it runs in (cmd.exe on Windows, POSIX quoting elsewhere), and fails with an error naming git when it cannot list changed files, instead of checking nothing.
- `nativ checks suggest` no longer offers a per-file check with a literal `{files}` placeholder.

## 2.10.0

### Added

- **Code style learning.** `nativ style scan` measures the style of the existing TypeScript, JavaScript and Python code and records it in `.ai/code_style.json`. `nativ style show` prints it (`--files` gives the slice for those files). `nativ style decide <rule> --follow nativ|codebase` settles, once per rule, where the codebase breaks a nativ rule; it is human only and denied to agents.
- **Style reaches workers and checks.** `nativ init` scans an existing git codebase of 10 or more files by itself, and `nativ update` hints at it. `nativ task next` and worker prompts carry a short per-task style summary, and the `nativ://code-style` MCP resource is read-only. The new `codeStyle.styleDrift` setting (`off`, `warn` or `block`, default `warn`) flags new code that departs from the learned style. `status`, `doctor`, `validate` and the Studio show the style state.

### Changed

- **Human gate.** Human-only commands (`task complete --no-verify`, `task start --force`, `task unlock`, `task reclaim --force`, `learn approve`/`reject`, `style decide`, `db sync`) run only in an interactive terminal. `CI`, `GITHUB_ACTIONS` and `GITLAB_CI` no longer open the gate. The one documented override is `NATIV_HEADLESS_OVERRIDE=1` (or `true`); `NATIV_CI_OVERRIDE` stays as an alias and now accepts only `1` or `true`, not any non-empty value. If you ran human-only commands in CI, for example `db sync --yes`, set `NATIV_HEADLESS_OVERRIDE=1` in that job. An agent with a shell could still set the override on purpose: the gate, the deny rules and the directive are layers, not a sandbox.
- **Claims.** A claim's identity is `NATIV_AGENT_ID` (or `--agent` on `task start`). With an id set, `task next` returns your own in-progress task first and skips tasks freshly claimed by another id, and `task complete` and `task block` refuse such a task. A caller with no `NATIV_AGENT_ID` is never refused because of a claim, and a claim older than 4 hours never blocks. Separately, `task complete` re-checks the task after verification. For any caller, with or without an id, it changes nothing and exits 1 if the task was completed, blocked or claimed by another id meanwhile, so completing an already-completed task now exits 1 instead of rewriting it. The directive now says each parallel agent and each extra session needs its own `NATIV_AGENT_ID`; run `nativ update` to pick it up.
- **Who did it.** Human-only actions record the person from `git config user.name`: a lesson's and a style decision's `decidedBy`, an unlock entry's `by`, and a task's `overrides` list of `{action, at, by}` for `start --force`, `complete --no-verify` and `reclaim --force`. An override is recorded only when it overrode something. All fields are optional, it is a record and not a permission, and the email is never stored.
- **`nativ validate`** fails (exit code 1) on duplicate task ids, archived milestones included, and on duplicate milestone ids.
- Circuit-breaker escalations report the task's own role instead of always `backend`.
- `nativ bench` runs headless without an override, because the concurrency scenario completes its tasks through real verification.
- **Worktrees.** Agent branches (`agent/task-*`) are local. `nativ worktree merge` merges into your checked-out branch and deletes the agent branch; push your own branch. nativ never pushes. With `.ai/` hidden, CI cannot see the plan, so nativ adds no CI job.
- **Clean-code rules for workers.** `AGENTS.md` and the native engine's worker prompt now ask for the simplest readable code, with no conditional whose branches give the same result and no variable that mixes concatenation with a ternary. Data access must go through the project's models or ORM, not raw SQL or direct connection calls. Errors are handled where they happen, never hidden in a default value. The verifier checklist flags raw SQL, direct connection calls and swallowed errors.

## 2.9.2

### Added

- **Run transcripts.** Every agent run dispatched from the Studio is recorded turn by turn in `.nativ/runs/transcripts/<runId>.jsonl`: assistant text, thinking, tool calls with their input, tool results with their latency, and token and cost totals per turn. The native and cli engines write the same format. Secrets are masked before they reach the file, long fields are clipped, a transcript is capped at 5 MB, and the newest 200 are kept. `"transcripts": false` in `.nativ/config.json` turns recording off.
- **`nativ runs list` and `nativ runs show <run>`.** List recorded runs (filter with `--task`, `--limit`, `--json`) and replay one in readable form (`--full` for uncut output, `--json` for the raw events). `replay` is an alias of `show`, and a task id shows that task's latest run.

### Changed

- `.nativ/runs/` is now ignored when nativ files are shared in git (`--git-visibility shared`), so transcripts are not committed by accident.
- The secret masking used for provider prompts moved to `src/core/redact.ts` and is shared with the transcript writer. Behavior is unchanged.

### Removed

- **The `claude-api` provider.** Triage and the other provider roles no longer call the Anthropic API with `ANTHROPIC_API_KEY`. The default order is now `claude-cli`, then `gemini`, then the offline rules engine. A `.nativ/config.json` that still names `claude-api` keeps working: unknown provider ids are ignored and the role falls back to the default order. `ANTHROPIC_API_KEY` is still used by the Studio native runner, and it is still redacted from prompts that leave the machine.

## 2.9.1

### Added

- **Plan compaction.** `nativ milestone archive <ids> --summary "..."` moves a finished milestone into `.ai/archive/` once the regression suite passes, and `nativ milestone restore <id>` brings it back. `nativ task show <id>` reads one task, archived or not. MCP tools `nativ_milestone_archive` and `nativ_task_show` cover archive and show; restore stays CLI only.
- **Archived milestones count everywhere.** `nativ status` and the Studio keep archived tasks in their totals, dependencies on archived tasks count as met, `nativ validate` fails when an archive file is missing or does not match, and `verify --all` skips archived tasks.
- **`regressionCommand` setting.** The test suite `nativ milestone archive` runs, saved by `--check`.
- **Project manager guide.** After the verifier passes a milestone: archive it, tell the human, suggest `/clear`.

### Changed

- **Smaller JSON by default.** `nativ status --json` returns full tasks only for the active milestone, and `nativ task list --json` (and `nativ tasks --json`) returns a short summary per task. Pass `--full` for the old output. Scripts that read these may need to change.

### Fixed

- **`--json` on `task list`.** The help promised a summary, but the CLI always printed every field. It now matches the MCP tool.
- **Checks ran twice.** The worker guide told workers to run a task's check before `nativ task complete`, which runs it anyway.
- **Startup instructions loaded twice.** With nativ installed as both a plugin and in the project, the plugin's hook now stays silent.
- **Git Bash found by clean checks on Windows.** Clean check environments now pass `ProgramFiles` and `ProgramFiles(x86)` on Windows, so native runner checks find Git Bash without a `verifyEnv` workaround.

## 2.9.0

### Added

- **Clean checks.** A task's check runs in a throwaway copy of the repo with only the files git ships and a minimal environment. Defaults: prototype off, solo on, enterprise on. Use `--isolation none|clean` (or `--clean`) on `nativ verify` and `nativ task complete`. Under enterprise, `--isolation none` on `task complete` needs an interactive terminal. Config keys: `verifyIsolation`, `verifyIsolationFailure`, `verifyEnv`, `verifyLinks`.
- **Portability warnings.** When a check passes only on your machine, a failure in the clean copy warns "Passes only on this machine". nativ names the test lines that read gitignored files or spawn `nativ`.
- **Check types.** Tasks take a `verificationKind` (unit, integration, static-config, docs, probe, manual) through `nativ task add --kind`, plus `--notes`. `--kind docs` defaults its check to `nativ check docs`. A manual task needs notes.
- **Skipped-check policy.** `skippedCheck` allows a skip in prototype, warns in solo and blocks in enterprise. A skip passes quietly only for a manual task with notes. Tasks with no kind only warn.
- **`nativ check docs <files>`.** Checks backticked file paths, `<PLACEHOLDER>` tokens against the file the paragraph names, setting names used in assignments or as variable references, and nativ subcommands and flags. Supports `--json`. Skip lines with `<!-- nativ-check-ignore -->`, or wrap them in the `-start` and `-end` pair.
- **Fail-loud config rule.** Code-shape reports "config" findings for reads of settings that silently fall back to empty, such as `?? ''`, `|| ''`, `?? null`, Python `os.getenv('X', '')` and unchecked Go `os.Getenv`. Setting: `codeStyle.configFallback` (off, warn or block; default warn). Opt out per line with `nativ-allow-fallback`.
- **nativ stays out of git.** `nativ init`, `setup` and `update` add a managed `# >>> nativ (managed) >>>` block to the project's `.gitignore`, listing only files nativ generated. `--git-visibility hidden|shared` sets it (default hidden); shared keeps only secret and machine files ignored. `nativ doctor` warns when the block is missing (`--fix` adds it) and prints the `git rm --cached` command for nativ files already committed. It never runs that command.
- **`nativ task add --new-milestone <name>`.** Starts the next milestone when the others are done. `--force` works only from the CLI.

### Changed

- **Verification environment.** Checks get an allowlisted environment, and a timed-out check stops its whole process tree. `CI` inside a check no longer bypasses human-only steps. A check command may not set `NATIV_CI_OVERRIDE` or `NATIV_HEADLESS_OVERRIDE`; `nativ validate` and `task add` reject it.
- **`--accept` keeps each value whole.** A `|` no longer splits a criterion.
- **Guides.** AGENTS.md says required settings fail loudly and tests read only tracked files. The verifier has a "Weak verification" step and a config-fallback checklist item. The architect says what a real check looks like for each kind.

<!-- nativ-check-ignore-start -->
## 2.8.0

### Changed

- **One set of Studio state words.** Every page says Up next, Running, Done or Stuck. "Ready", "Blocked", "Waiting", "Just finished", "Idle" and "completed / started" are gone. A failed run shows as Stuck. A stopped run, or a claim older than 4 hours with no active run, shows as Up next.
- **Plain agent names.** Home, Tasks and Team show names such as "QA tester" instead of `qa-tester`. Team merges alias rows of the same agent.
- **Quieter shell.** The pulse strip shows only non-zero counts and hides when everything is zero. The dispatch button hides when nothing is ready instead of showing a grey "Nothing ready". "Abort" is now "Stop". The Benchmarks nav badge is gone. The workspace path no longer breaks mid-word.
- **Slimmer runner console.** Stop shows only while a run is active. Open diff, Clear and Auto-scroll sit in a More menu. An idle console hides its empty stepper and zero totals.
- **Tasks page.** A list row opens the task drawer, the same as a Board card. Filters with no tasks are hidden. The Board always shows its four lanes, and an empty lane says "None". The drawer has "Watch live", and "How it is checked" wraps.
- **Home.** Recent activity shows one row per task with its title and state, for example "Done, took 4m 00s".
- **Flow.** Plan cards show titles on up to two lines.
- **Database and Benchmarks.** "Not set up" is neutral, and red means only a configured connection that is offline. The header Connection Settings button is the single way in. Benchmarks lists scenarios that were not run on one line.
- **Option trade-offs.** The architect, the project manager and the shared directive add one line on when the non-recommended option would be the better choice.
- **Verifier report.** The verifier reports contract findings and code style findings in separate parts.

## 2.7.0

### Added

- **Design profiles.** The Design Profile in `.ai/ui_specs.md` picks `taste-v1` or `taste-v2`. Workers follow the chosen profile's rules before they build UI. Native mobile and terminal UI get no profile and follow only their own spec; an unset profile makes frontend workers escalate.
- **Bundled taste-skill v1 and v2.** init and update install `.ai/design/taste/` with each version's `SKILL.md` and a short `DIGEST.md` that workers read first. Untouched copies refresh on update. Credit: Leonxlnx, MIT License, pinned at commit `717446e`.
- **`nativ init --design`.** Choose the design profile when scaffolding a project.
- **`nativ design check`.** Scans UI files with eight rules for emoji, em and en dashes, `h-screen`, scroll listeners, pure black, Google Fonts links, hand-rolled icons and custom cursors. Exits 1 on errors; warnings never fail. Supports `--profile` and `--json`.
- **Frontend pre-flight.** The frontend guide runs `nativ design check` on the task's UI files before a worker finishes.
- **Doctor findings.** `nativ doctor` reports the design profile (`specs:design-profile`) and the bundle (`design:taste-bundle`).

### Changed

- **Studio redesign.** Studio follows the taste-v1 design profile in a monochrome "Ink" direction. It has light and dark themes, and color is used only for status.
- **New wordmark.** The nativ wordmark replaces the old letter logo and follows the theme.
- **Phosphor icons.** Studio icons are now Phosphor (MIT). See Third-party notices in the README.
- **Pulse strip.** A strip under the top bar shows milestone progress and running, blocked and decision counts on every page.
- **Dispatch button.** The top bar has a "Dispatch `<next task>`" button.
- **Inspector.** The console drawer is now a right-side inspector. On narrow screens it is a sheet.
- **Home is a "now" page.** It shows decisions, running tasks, up next, milestone progress and recent activity.
- **Tasks list.** Tasks defaults to a list grouped by milestone, with filters and a Board toggle.
- **Team roster.** Team is a roster table.
- **Worktrees.** Worktree changes open in the inspector.
- **Restyled pages.** Flow, Benchmarks, Database and dialogs are restyled.

### Removed

- The `nativ` design profile and every nativ-authored design rule. `nativ init --design` and `--profile` accept only `taste-v1` or `taste-v2`; `nativ design check` exits 1 until a profile is set or passed.
- The Anti-Generic Checklist (Web, Marketing pages, Mobile) from `ui_specs.md`, and the Transitions and Active state lines of its Accessibility section.
- Frontend guide: Visual style, Anti-generic rules and Build-time details, plus the `nativ` fallback and the style and Marketing pages checks in Before you finish.
- Flutter guide: Anti-generic rules.
- Architect guides: the `nativ` profile choice, the Inter typeface rule and the Anti-Generic and Marketing pages checks.
- Doctor finding `specs:marketing`.
- `nativ update` does not change an existing project's `.ai/ui_specs.md`, so projects keep their own text. Their frontend workers escalate UI tasks until the architect fills the Design Profile.

## 2.6.0

### Improved: token usage and autonomy

- **Leaner directives.** `AGENTS.md` (-17%), `CLAUDE.md` (-20%) and the worker and verifier agents are shorter. Subagents no longer re-read `AGENTS.md`, which already reaches them through `CLAUDE.md`. The human-communication rules now live in one place.
- **Compact JSON.** `task next`, `task list` and `triage --json` print single-line JSON. `recommendedContractSlice` is a bare file list.
- **Brief task list over MCP.** `nativ_task_list` returns a short summary per task; pass `full: true` for every field.
- **Self-healing ladder.** `AGENTS.md` and `CLAUDE.md` tell agents to retry, patch additively, then run `nativ triage --all --apply --json`; only `REQUIRE_HUMAN_DECISION` items, destructive changes, credentials and repeated failures reach the human.
- **Resumable sessions.** The SessionStart orientation lists blocked tasks and pending escalations.
- **Budget guard.** `tests/test-token-budget.mjs` fails when an always-loaded file outgrows its token budget.

### Added

- **Self-healing guide.** `docs/self-healing.md` explains the hands-free loop end to end: claims, the escalation ladder, reclaiming stuck tasks and notifications.
- **`nativ_validate` MCP tool.** A read-only contract check for MCP hosts that returns only the problems and a verdict, not every passing line.
- **Notifications when nativ needs you.** A `notify` webhook (Slack, Discord, ntfy, any JSON endpoint) or command in `.nativ/config.json` is called when triage returns `REQUIRE_HUMAN_DECISION` or the circuit breaker blocks a task, once per escalation. Webhooks must be https. `nativ notify test` sends a sample. Failures are recorded, never fatal.
- **`nativ_triage` MCP tool.** Hosts that only speak MCP can now run the self-healing step: it evaluates pending escalations (or one), applies sandbox-proven additive fixes, and returns the decision card for items a person must decide. The directives and session orientation point to it.

### Fixed

- **Tasks are claimed, not just started.** `task start` refuses a completed or blocked task and one whose dependencies are unfinished, and records `claimedBy` (`--agent` or `NATIV_AGENT_ID`) and `claimedAt`. Another agent cannot start a task with a fresh claim; a claim older than 4 hours can be taken over. Complete and block release the claim. A person can override with `--force`. `nativ_task_start` takes an optional `agent`.
- **Stuck tasks recover.** `nativ task reclaim` (and `nativ_task_reclaim`) returns `in_progress` tasks with a claim older than 4 hours (`--older-than`) to pending, so a crashed agent no longer leaves a task stuck forever. `--dry-run` reports only. The SessionStart orientation lists stale tasks, and the self-healing ladder covers them.
- **Provider calls survive network blips.** A network failure or a 5xx answer from Claude API or Gemini is now a `TRANSIENT` error, retried on the same provider twice (about 0.5s and 1s, with jitter) before the chain moves to the next provider. Rejected requests and timeouts are not retried.
- **Shared JSON files are written safely.** Contract patches, `.nativ/config.json`, task unlocks, provider cooldowns and runner records now go through one atomic writer that retries Windows sharing violations; contract patches no longer fail silently on Windows. Config and unlock changes are read-modify-written under a lock, so parallel writers keep each other's keys, and a config file that does not parse is left untouched instead of being wiped. Studio reports a failed triage-config save instead of claiming success.
- **Locks wait as long everywhere and leave no empty files.** The plan lock now waits about 5s like the other locks (it gave up after about 0.4s), and locking a file that does not exist no longer creates an empty one that JSON readers cannot parse.
- **Unknown escalation types are refused.** `nativ task escalate --type` used to turn a typo into `architectural_ambiguity` silently; it now lists the valid types and writes nothing. The CLI and MCP share one list.
- **`nativ init` writes the architect guide.** It copied a fixed list of eight guides and skipped `architect.md`; it now copies every guide in the templates. `nativ validate` checks the architect guide when present.
- **Windows paths in `.mcp.json` count as machine-specific on every OS.** A `C:/...` command was treated as portable when setup ran on Linux or macOS.
- **Continuous integration.** `.github/workflows/ci.yml` builds, checks the plugin sync and runs every suite on Ubuntu (Node 20 and 22) and Windows (Node 22) for pushes to `main` and `dev` and for pull requests. The test runner clears `CI` and the headless overrides for each suite, so tests behave the same on a laptop and in CI.
- **SQLite on Node 20 explains itself.** SQLite support uses `node:sqlite`, which ships with Node.js 22.5+. On Node 20 the database commands and Studio now say so plainly instead of failing with an unknown-module error. The contract-generator tests no longer depend on `node --test` glob support, which Node 20 lacks.
- **`npm test` runs every suite.** `tests/run-all.mjs` keeps going after a failure and lists every failed suite at the end.

## 2.5.1

### Fixed

- Added missing `architect` role guide (`templates/dot-ai/subagents/architect.md` and `.ai/subagents/architect.md`). `nativ doctor` no longer warns about the architect role having no guide.

## 2.5.0

### Added

- **Adaptive Ceremony Profiles.** Introduced `nativ profile [prototype | solo | enterprise]` to adapt framework rigor across all development stages:
  - **`prototype`**: Zero-friction exploration for hackathons and day 1 greenfield projects. Relaxes scope enforcement, enables contract auto-adoption without escalation halts, and disables test integrity blocking.
  - **`solo`**: Lightweight agility for solo microservices and utilities with advisory warnings and auto-evolving contracts.
  - **`enterprise`**: Full production rigor with strict role boundaries, formal contract governor review, test integrity protection, and circuit breakers.
- **Native CI/CD Headless Automation.** `refuseHeadless` now detects CI environments (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `NATIV_CI_OVERRIDE`) to permit headless test verification and automated pipeline gates without TTY failures.

### Improved & Refactored

- **Modular Architecture.** Decomposed large monolithic modules into focused, single-responsibility submodules adhering to the ~300-line standard:
  - `src/commands/task/`: Split into `task-query`, `task-lifecycle`, `task-add`, `task-escalate`, and `task-common`.
  - `src/core/verifier/`: Split into `executor`, `phases`, and `task-verifier`.
  - `src/core/setup/`: Split into `types`, `config-merger`, `template-planner`, `setup-planner`, and `session-context`.
  - `src/commands/db/`: Decoupled database introspection (`db-introspect`) and ANSI terminal presentation (`db-formatter`).
  - `src/commands/triage/`: Decoupled triage persistence (`triage-store`) and interactive card UI (`triage-ui`).
- **ESM Type Re-exports.** Fixed TypeScript interface re-exports in barrel files using explicit `export type` syntax.

## 2.4.1

### Fixed & Improved

- **Resilient Spec Slices Resolution.** Enhanced `resolveSpecSlices` in `src/core/spec-slices.ts` to gracefully resolve non-standard and shorthand contract/spec references across `.ai/` contracts:
  - **Shorthand Markdown Section Anchors:** Supports numeric and prefix section references (e.g. `ui_specs.md#6`, `ui_specs.md#15`, `ui_specs.md#15.1`) by matching section prefixes when exact heading slug matches are not found.
  - **JSON Root Keys without Leading Slash:** Automatically resolves JSON references missing a leading slash (e.g. `api_contracts.json#confirmationPageContracts`, `api_contracts.json#legalDocumentsContract`) by falling back to root property pointers and dot-path navigation.
  - **Route Names Lookup:** Resolves named route references (e.g. `api_contracts.json#coaches.payment-qr`, `company.coaches.payment-qr`) across `routingPolicy.playerRoutes`, `venueScopedRoutes`, and other route collections.
  - **Mail Events by Trigger:** Resolves mail event references by trigger name (e.g. `api_contracts.json#Coach Lesson Booked`, `Coach Payment Proof Uploaded`).
  - **Database Schema Tables:** Resolves table references directly by name in `relevantTables` and `tables` collections (e.g. `db_schema.json#legal_documents`, `db_schema.json#coach_bookings`, `db_schema.json#sports`).

## 2.4.0

### Added

- **Learnings.** `nativ learn propose` (and the `nativ_learn_propose` MCP tool) records a project
  lesson the contracts do not capture. A human approves it with `nativ learn approve` in an
  interactive terminal, after seeing the full lesson; a lesson that changed during review is not
  decided. Approved lessons reach `nativ task next --json` as `learnings`, scoped to the task's
  role and target files, at most five.
- **Verify phases.** `verifyPhases` in `.nativ/config.json` lists checks (type check, lint) that
  run before every task's own command in `nativ verify` (once per batch), the `task complete`
  gatekeeper and Studio dispatch. They are always read from the main checkout, and an unreadable
  config fails verification instead of skipping it. A failure names the phase, in Studio too.
- **Escalation history.** `nativ task next --json` adds `priorEscalations`: the task's settled
  escalations with how each was settled, so a worker does not raise a settled gap again.
- **Explorer agent.** An `explorer` subagent with only Read, Grep and Glob (Sonnet; the project
  manager passes Haiku for a quick lookup) maps existing code: layout, components, routes, data
  models, conventions, drift against the contracts, and suggested target files for a feature. The
  architect saves its report as `.ai/codebase_map.md` after the human approves, stamped with the
  commit it describes.
- **Harness checks in `nativ doctor`.** Flags `disableAllHooks` (fail) and `bypassPermissions`
  (warning) in project or local Claude settings, settings files it cannot read, well-known
  credential formats in files agents read (file and line only, never the value), roles with no
  guide, hand-edited role guides, lessons waiting for approval, an unreadable lessons file,
  and a `ui_specs.md` that predates the Marketing pages checks.

### Changed

- `nativ task unlock`, `nativ task complete --no-verify` and `nativ db sync --yes` now refuse to run
  without an interactive terminal, like `nativ learn approve`. Agents run headless, so this holds
  even where no permission rule is installed. `task unlock --revoke` still works anywhere.
- Completing a task closes its pending escalations, and Studio's Needs you no longer lists
  completed tasks.
- The enforcement hook reads the enforcement mode and unlocks from the main checkout, also inside a
  task worktree, and guards `../..` paths from a worktree into the main checkout's `.ai/`, `.nativ/`
  and secrets.
- `.nativ/` is protected like `.ai/`: the enforcement hook flags agent edits there, setup adds ask
  rules for it, and Studio's native runner refuses it. Agents are also denied reading
  `.nativ/*.local.json`.
- Design-time rules (fonts, color, marketing page layout) moved into the Anti-Generic Checklist of
  the `ui_specs.md` template, checked by the architect. The frontend guide keeps build-time rules,
  and its design read applies only to Standard or Full work that renders a screen.

## 2.3.1

### Fixed

- Studio Dispatch on Windows: task text with quotes or symbols like > could cut off the agent's instructions and send its output to a stray file.

### Removed

- The simulation endpoints (`/api/pipeline/simulation/start` and `/stop`) that fed the old Workflow Canvas.

## 2.3.0

### Changed

- **Studio redesign.** New Home, Tasks, Flow and Team pages focused on what needs you, what
  finished, how the work connects, and how each agent is doing. Ctrl+K command palette to find
  any task, a detail panel to read and act on one task, and light and dark themes.

### Removed

- Agent Cockpits and Workflow Canvas pages and the simulation controls in the UI. The
  simulation server endpoints remain for now and will be removed in a later cleanup.

## 2.2.0

### Added

- **Dual-Track Intake (Experience-First vs Data-First).** The `ui_specs.md` template can now start from either user experience (sketches and flows) or data structure (tables and entity relationships). Both paths lead to the same component map and style tile.
- **Semantic Component Trees.** Components now organize into a hierarchical structure with semantic roles: layout containers, data display, input controls, feedback, and navigation. The component map in `ui_specs.md` reflects these roles.
- **Stack-Aware Style Tiles.** Style tiles now include platform-specific variants. A web style tile shows how a design token adapts across desktop, tablet and mobile breakpoints. Flutter tiles show platform-native adaptations for iOS, Android and Cupertino.
- **Contextual Typography.** The `ui_specs.md` template documents font scales in context: scale per platform, role (heading, body, caption, code), and how type tokens map to semantic roles in components. Font sizes, weights and line heights are specified per context, not globally.
- **Mutation State Specs.** Every input component, button, and interactive element now carries a spec for its mutation states: default, hover, focus, disabled, loading, error and success. States are shown in the wireframe notes and in the component section.

## 2.1.0

### Added

- **Design-first planning.** The `ui_specs.md` template is rewritten around planning levels (Quick, Standard, Full), content samples, user flows, wireframes, a component map and a style tile. The architect, frontend and flutter guides are leaner.
- **Optional task fields** `specRefs`, `complexity` and `acceptanceCriteria`: `nativ task add --spec-refs --complexity --accept`, and the same fields on the `nativ_task_add` MCP tool.
- **Spec slices.** `nativ task next --json` returns `specSlices` and `specWarnings` for a task's `specRefs`, the native run engine adds a `<spec_slices>` block to the worker prompt, and `nativ validate` warns about refs that do not resolve.
- **Complexity-based model routing.** `nativ task next --json` returns `recommendedModel` (simple: haiku, standard: sonnet, complex: opus). Override it with `workerModels` in `.nativ/config.json`. The run engine uses it when no model is given, and the project manager passes it as the Agent `model` parameter. Works with a Claude Pro login; no API key.
- **Code style rules** for workers in `AGENTS.md`, and a code-shape check in `nativ verify` for long lines and long comments. It warns by default; configure it with `codeStyle` in `.nativ/config.json`. The `nativ task complete` gatekeeper runs it too, warn-only.
- **API spec links.** `specRefs` can point at an endpoint by method and path (`api_contracts.json#GET /path`) or by endpoint id (`api_contracts.json#<endpoint-id>`).
- **Design Brief step** in the Architect procedure. It records the primary platform and comes before the design directions.

### Changed

- **`nativ_task_complete` over MCP refuses `skipVerify`.** Only a human at a terminal can skip verification.

## 2.0.2

- **`nativ doctor` no longer reports a failure on a brand-new project.** Right after `nativ init`, Claude Code lists the project's `nativ` MCP server as "Pending approval" until you approve it, which is the expected first state. Doctor showed it as a red failure and exited 1. It is now a warning that tells you to open `claude` in the folder and approve the server; a server that genuinely fails to connect is still a failure.

## 2.0.1

Documentation and package metadata only; no behaviour changes.

- **npm is the only install path.** The source repository is private, so the instructions for `npm install -g github:...` and for adding the plugin marketplace were removed from the README and the installation guide. `nativ setup` is the complete route: it writes the agents, the enforcement hook, the MCP entry and the permission rules, which a plugin cannot ship.
- The plugin files still ship inside the package (`plugin/`) and can be tried for one session with `claude --plugin-dir`.
- `package.json` no longer declares `repository`, `homepage` or `bugs`, so the npm page has no dead links.
- The 2.0.0 entry below still mentions the plugin marketplace; that route is not available outside the private repository.

## 2.0.0

nativ is now role-based and Claude-first. The roles (architect, project manager, worker, verifier) are fixed; the model behind each one is configurable, and Claude Code is the default host for all of them. Antigravity and Gemini still work as an optional architect.

### Added

- **Provider chain for Tier 1 triage.** Claude Code under your own login first (no API key needed), then the Anthropic API, then Gemini, then the offline rules engine. A provider that hits a usage limit is remembered and skipped until it resets, so a limit no longer stalls triage.
- **Role enforcement.** `nativ hook check` runs before every file write from Claude Code. It flags or blocks writes outside the active task's `targetFiles`, writes under `.ai/` from anyone but the architect, and writes to secret files. Modes are `warn` (default), `block` and `off`, set in `.nativ/config.json`. `nativ task unlock <id>` lifts scope for one task and is deliberately not available to agents. `nativ hook status` shows what applies.
- **`nativ setup` and `nativ doctor`.** Setup writes and merges `.mcp.json`, `.claude/settings.json`, `.claude/agents/`, `AGENTS.md` and `.nativ/config.json` without overwriting your own settings. Doctor checks the integration, asks Claude Code whether the MCP server connects, and `nativ doctor --fix` repairs drift. `nativ init` now runs setup.
- **Claude Code plugin and marketplace** (`njeybe/nativ`), generated from the same sources as setup.
- **Agent defaults for a Claude subscription.** Architect on Opus, worker on Sonnet, verifier on Haiku, with turn caps; triage on Haiku.
- **`nativ_doctor`** MCP tool (read-only).
- **`AGENTS.md`** as the one canonical directive. `CLAUDE.md` and `GEMINI.md` point at it.

### Changed

- **The npm package is now `@njeybe/nativ`** (it was `nativ-cli`). The command is still `nativ`. `nativ-cli` stays on npm and is deprecated in favour of the new name.
- **`nativ update` no longer overwrites files you edited.** It refreshes only files nativ wrote and you have not touched, keeps the rest and reports them, and `--force` replaces them. It also restores `AGENTS.md`, the agents and the hooks. It never touches your contracts.
- **Dispatched agents no longer run with `--dangerously-skip-permissions`.** The runner and Studio use `acceptEdits` plus a per-task allowlist, so the deny and ask rules and the enforcement hook apply. A task that needs another command is denied instead of run; widen the list with `NATIV_RUNNER_ALLOW`.
- Claude is the default architect and triage provider. Wording across the CLI, templates and docs names roles instead of one vendor.
- `nativ --version` and the MCP server report the version from `package.json`.

### Removed

- **The `agentj_*` MCP tools and the `agentj://` resources.** Only `nativ_*` and `nativ://` remain. The `.agentj/*.local.json` secret patterns and the `AGENTJ_DEV_DATABASE_URL` / `AGENTJ_PROD_DATABASE_URL` variables are still recognised.

### Migrating from 1.x

1. Switch to the new package: `npm uninstall -g nativ-cli`, then `npm install -g @njeybe/nativ`. If your own MCP configs or `nativ setup --command` use `npx -y nativ-cli`, change that to `npx -y @njeybe/nativ`.
2. Rename any `agentj_*` tool or `agentj://` resource in your own configs to `nativ_*` and `nativ://`.
3. In each project run `nativ update`, then `nativ doctor` (add `--fix` if it reports drift).
4. Open Claude Code in the project once and accept the trust dialog; until then it ignores the project's permission rules.
5. If `nativ doctor` warns that a `nativ` MCP server in your user or local scope shadows the project's, remove it: `claude mcp remove nativ -s local`.
6. Optional: `nativ setup --enforcement block` once you trust the scope rules.

## 1.0.0

Initial release.
<!-- nativ-check-ignore-end -->
