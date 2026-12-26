# Redesign record: #111 trial

This record covers the #111 trial of the business design and the technical tools. The approved guides are
`studio-business.md` and `studio-tools.md` in this folder. The trial is this redesign itself.

## Trial summary for the owner

Result proposal: keep the steps of the build. Two additions:

- A task lists every file that a new screen touches before it starts.
- Each screen is compared with its approved picture, using data that nativ itself accepts, before anyone calls it
  done.

## Tests that lock the old look

Counted by test title: each test is listed once, under the first page or area it checks. The list was made from
the test titles in `studio/tests`; check each body before the build starts.

### Look or structure that will fail with the new design

- Overview: `studio.spec.ts` "Overview distinguishes active work, failures and decisions",
  "Overview tabs work from the keyboard and preserve the queue after inspection".
- Overview and phone dock: `studio.spec.ts` "Release filters stay reachable on desktop, tablet and phone",
  "the phone dock and release strip lead directly to history and the queue".
- Layout across screens: `studio.spec.ts` "responsive layout, mobile drag and settings",
  "all screens remain reachable at ${width}px in both themes and materials".
- Tasks: `studio.spec.ts` "find a queued task and return to the dependency view on a phone".
- Agents: `studio.spec.ts` "phone layouts keep timing controls and the final directory row reachable",
  "tap a role, edit its next run, return to the dock and swipe between screens".
- Needs you and Overview notices: `live-states.spec.ts` "the offline notice is one row with Try again on the right
  on desktop", "on a phone Try again sits under the text and is not full width".
- Agents: `live-states.spec.ts` "Agents bars follow each window and keep the legend note",
  "Agents rows put the icon left of three stacked lines at ${size.name}".
- All six pages: `live-states.spec.ts` "all six pages fit and pass axe as ${mode} at ${width} px in both themes".
- Overview ring and header: `live.spec.ts` "the progress ring has 80 ticks and the phone header keeps its counts
  on one line", "phone owners can find plan controls and copy Add task guidance" (layout part only).
- Tasks and plan controls: `live.spec.ts` "plan state stays on one line in one pill at ${width} px",
  "a narrow rail folds every plan action into one status menu", "live layouts stay in bounds and expose labeled
  controls".
- Activity and Needs you: `live.spec.ts` "Agents, Tasks, Activity and Needs you open the same task inspector" is a
  behaviour test and stays; its visual part (inspector placement) will change.
- Settings: `live.spec.ts` "Settings at 1440 px in ${theme} is saved for review",
  "live Settings theme previews keep a gap and stay under 36rem at 1440 px".
- Project stamp and gear: `live.spec.ts` "the project stamp stays visible without overflow at ${width}px",
  "on a phone the gear sits in the header and a right swipe leaves Settings".
- All five destinations: `migration.spec.ts` "on a ${label} all five destinations, Settings and Needs you fit and
  open" (fit part only; the open part is a behaviour check).
- Models: `studio.spec.ts` "four states, model locks and zero results" (layout and copy of states; the state rules
  stay).

### Behaviour tests that must keep passing

- Auth, sessions, links and cookies: all of `studio/tests/host.test.mjs` (sign-in links, viewer and owner access,
  Core version checks, write refusals, proof access, inbox and bulk approval, undo, plan and task controls).
- Host start and child process: all of `studio/tests/child.test.mjs`.
- Live data and writes: `live.spec.ts` "live progress refreshes", "owner saves through Core and the current run keeps
  its original model", "a lost reply is reconciled without a second save", "when Core is asleep snapshots stay
  readable", "Activity keeps the chart, agent counts and feed in agreement", "Blocked tasks opens every milestone
  filtered to Blocked", "Up next opens Queued", "Checks merges scorecard attempts", "Evidence loads all four artifact
  kinds on demand", "Decisions scopes proposals and recorded outcomes to the inspected task".
- Offline and access states: `live-states.spec.ts` "an unreachable host with a snapshot names the host",
  "Core down with a snapshot names Core", "a rejected session clears saved data and returns to sign in",
  "a failed provider read keeps assignments visible and says changes are paused", "Worktrees is project-wide".
- Owner and viewer controls: `live.spec.ts` "viewers and disconnected owners are told why review is unavailable",
  "offline owners have no decision actions", "offline owners have no plan or task controls",
  "Host tools stay local for a project owner", "Agents hides Manage from viewers".
- Settings and saves: `live.spec.ts` "project settings validate bounds and confirm only the changed values",
  "Home layout saves density and tile choices for everyone", "a lost project save reply requires a fresh read".
- Keyboard and return paths: `studio.spec.ts` "keyboard users return to the opener after closing settings",
  "Settings returns to the same search and focus on desktop, tablet and phone".
- Migration: `migration.spec.ts` "Add task gives copyable guidance and returns focus when done", "Pause plan lives
  in the shared plan controls", "every worktree row opens something", "every destination, Tasks tab and inspector
  tab reopens after a reload", "closing the Studio host leaves Core unchanged".
- Sign-in: `sign-in.spec.ts` all tests (the signed-out screen is outside the six pages).
- Pure logic: `activity-history.test.mjs`, `run-spans.test.mjs`, `studio.test.mjs`, `live-boundary.test.mjs`,
  `cleanup.spec.ts`.
- Colour rule: `palette.test.mjs` "only pass, fail and warning tokens may use color" stays, because teal, coral and
  gold remain the status colours. Check it again if the neutral palette adds tokens.

## Escalations

Counted as one line per escalation ID raised during the #111 trial, including those that were later resolved.

- Total: 15 (esc-77 to esc-91).
- About the design or its wording: 1 (esc-79, an old test against the approved Overview).
- About missing data or meaning: 3 (esc-77, esc-78, esc-80).
- About files missing from a task: 10.
- About a too strict test: 1 (esc-81).
- No layout gap was escalated: workers settled those themselves.
- The clean-up after the redesign raised two more, esc-92 and esc-93, both about files missing from a task.

## Changes asked for after the build

Counted as one line per change request made after the first build, whether the owner, the architect or the
verifier asked for it.

- 1 change: more space and fewer boxes. The owner took it back in favour of the approved design.

## Found before the owner saw the screen

Found by comparing the screenshots with the approved design. None of these reached the owner.

- The first Needs you screen was a side panel instead of a page, and its advice did not show real data.
- Row order on Overview.
- Button padding.
- Page titles.
- Settings still used technical words.
- The technical task panel.
- Rows of Needs you were broken by the style sheet of another page.

## Bugs found by the verifier

Counted as one line per verifier finding, with its finding ID, the screen and the file. A repeated finding counts
once.

- False failures shown after a finished change.
- A lost undo was shown as a failure.
- The date of the goal was shown as the date of a task.
- Silence after an unknown result.
- No meaning of yes and no for access problems.
- Missing tests.

## Where each page is now

- Overview: the progress ring, Active runs and Blocked work are removed; the page is the Needs you button, the
  business panel and the latest activity.
- Needs you: a full page with an Overview link and Escape; both return the focus to the control that opened it.
- Activity: three sections, Updates, Decisions and Reports, with a search; the open section is kept in the page link.
- Tasks: a board with the filters All tasks, Paused, In progress and Finished, a search, and a choice of goal (milestone).
- Agents: a directory of who is working on the project, the next run models, a timeline, and a sheet to message an agent.
- Models: one group for each role, primary roles first, with a search; a missing provider links to Settings, Providers and keys.
- Settings: the project's settings card, the Appearance card, and a Technical list that opens one tool at a time.

## Changed test files

- `studio/tests/overview.spec.ts`: two tests for focus return, from Escape and from the Overview link.
- `studio/tests/wording.test.mjs`: the exceptions for the two deleted files are removed.

## Result

All six pages (Overview, Needs you, Activity, Tasks, Agents, Models) were merged on 2026-12-26 with PR #121. One
change was asked for after the build and taken back. The review result of each page was not recorded, so it is not
given. The decision to keep, change or revert the steps is the owner's and is open.
