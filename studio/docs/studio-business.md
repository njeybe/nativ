# nativ Studio for a business owner

Open [the prototype](studio-business.html) locally. No installation or connection is needed.
Corner Shop is a fictional example as of Wednesday, 16 December 2026. All dates, people’s advice, results,
screens, prices and technical requests are illustrative. They say nothing about a live project.
The prototype changes only its own screen. Copy report can put text on your clipboard. Nothing is sent.
Use made-up text in the key form. The prototype never needs a real account.

## Try the ten-second test

1. Start on Overview. Look for the one decision that affects what the team can do next.
2. Select the receipt question. Can you explain what each choice changes, the downside and who advises it?
3. Try either button. Check the confirmation, cancel with Escape or confirm and look in Past decisions.
4. In Screen choose Needs you · Examples. State selects each independent case, including No explanation.
5. Use the gear to open Settings, then Technical. Close tools returns to Overview.
6. Open Weekly report and switch between This week, Last week and Milestone. Copy only the meeting text.

The screen and state controls reset the sample. Navigating within Studio keeps sample decisions during the visit.
The three requests in the inbox form one example project. Other decision states are separate scenarios.
Width offers 1440, 900, 390 and 320 pixels.

## What goes where

| Page | Owner’s first question | What to show |
|---|---|---|
| Overview | What needs me today? | One panel, with the next decision first, then finished work, expected dates, risks and cost. Recent activity below. |
| Overview → Needs you | What happens if I say yes or no? | Questions in full-width rows. Open one decision at a time. Name the affected work and state the risk in words. |
| Agents | Who is doing what? | Job, current or last task, and plain status. Open a job to read its purpose or message an active agent. |
| Tasks | What will customers get? | Name the benefit. Show what still fails, who is waiting and the next choice. Filters keep paused work easy to find. |
| Activity | What changed? | Updates, past decisions and reports. Separate the decision from work completed afterward. |
| Activity → Reports | What can I tell a client? | Dated results, quality, cost and open risks. Make the same report reachable from Overview. |
| Models | Which AI does each job? | Explain the job first, show the current choice, and explain that a change affects future work and may affect cost. |
| Settings → Technical | Where can a developer investigate? | Group worktrees, changes by file risk, benchmarks, transcripts, raw logs, provider sign-in and keys here. |

**Recommendation** — Keep one Technical area behind the gear. It is closed on arrival. It never adds a sixth page,
changes the other five pages or requires the owner to remember a mode. Technical details on one decision opens
only that record. It leaves the rest of Studio alone. Technical controls retain their current permissions.
The same shell, embedded Inter type, logo, icons, cards, rows, tabs, sheets and dialogs come from the approved design.
Keep neutral surfaces, teal for positive outcomes, coral for problems and gold for attention. Always include words.

## One question, two consequences

Start with one short question. Put the consequence for the shop before the internal process.
Show **If you say yes**, **If you say no**, **risk plus reason and reversibility**, then **advice**.
When judging a screen, include its actual image or recording before the buttons. Never infer a result from a file name.
Both buttons name the action. Highlight the supported recommendation even when it is the second choice.
Do not automatically focus a choice. Let the owner go back without deciding. Start confirmations on Cancel.
For permanent loss, repeat exactly what would be lost and at which step. A plan decision alone never removes data.

Use one closed **Technical details** disclosure. Keep project, time, local-only warning, original title, matched task links
or unmatched identifiers, reason, change, impact, original recommendation, alternatives and any supporting evidence.
Preserve missing values as missing and retain existing filtering of sensitive text. Never expose a key or raw protected record.
Critical warnings, changed evidence, an unmatched task and a local-only restriction also belong beside the action when relevant.

If an explanation is missing or incomplete, say “There’s no plain explanation yet. We don’t know what either choice
would mean for your shop.” Offer **Ask for a simpler explanation** with no approval or rejection.
This needs a new request to the author, tied to the request ID and version. Route to the project manager if the author
is unavailable. Keep the decision open. Show “Explanation requested” only after receipt, and offer retry on failure.
If the only missing piece is a named adviser, say “No recommendation supplied” and give both supported actions equal weight.
If the request changed, discard the old confirmation and show the current explanation before another choice.

## The examples, side by side

The middle column reproduces the illustrative technical inputs in the prototype. The right column is new writing.
The complete consequences, advice, risks and button text are in the matching card.

| Case | Technical input | What the owner reads |
|---|---|---|
| 01 Plan · Receipts | `addDependencies: ["task-128"]` Receipt totals depend on the shipping credit fix. | Should we fix the discount before working on receipts? **Wait for the fix** or **Let receipt work start** |
| 02 Plan · Dates | `addTargetFiles: ["src/offers/expiry.ts"]` Expiry logic lives outside the approved task scope. | Can the team change how the shop checks coupon dates? **Allow date changes** or **Limit work to the message** |
| 03 Lesson · Discounts | `insight: Exercise coupon re-entry after a cart refresh.` QA reproduced a second shipping credit on reload. | Should we remind testers to try the same coupon twice? **Add the reminder** or **Skip the reminder** |
| 04 Lesson · Hours | `insight: Format pickup cutoffs in the store timezone.` Browser timezone shifted the cutoff in the travel scenario. | Should we remind the team to show pickup times in the shop’s local time? **Add shop-time guidance** or **Skip this guidance** |
| 05 Escalation · Carts | `architectural_ambiguity · merge guestCart and savedCart on auth` Sign-in currently replaces the guest cart. | Should shoppers keep items from both carts when they sign in? **Keep both carts** or **Keep only the saved cart** |
| 06 Escalation · Notes | `schema_flaw · drop legacy delivery_note after migration` Migration does not copy notes on older orders. | Should we remove old delivery notes from past orders? **Allow removal** or **Keep the notes** |
| 07 Style · Errors | `swallowed-errors · pending · evidence.count = 6` Six files return defaults after failed reads. | Should new work report a problem when an order list won’t load? **Require a warning** or **Allow an empty list** |
| 08 Style · Settings | `config-fallback · pending · evidence.count = 3` Required settings use inline defaults in three files. | Should new work stop when a required setting is missing? **Stop and flag it** or **Allow backup values** |
| 09 Blocked · Discount | `release: true · verification attempts 3/3` Expected one $5 credit after reload, received two. New check covers reload. | Should the team try fixing the double discount again? **Queue another try** or **Keep work paused** |
| 10 Blocked · Emails | `release: true · verification attempts 3/3` Retry sends duplicate mail. No new reproduction steps. | Should the team try fixing duplicate receipts again? **Queue another try** or **Keep work paused** |
| 11 Proof · Pickup | `pickup-visible · review=true · stale=false · attempt 2` Pickup closing time must be visible before payment. | Can shoppers see when pickup closes before they pay? **Accept this screen** or **Flag missing hours** |
| 12 Proof · Total | `total-visible · review=true · stale=false · attempt 1` Total including delivery must be visible before payment. | Can shoppers see the full price before they pay? **Accept the price display** or **Flag the missing total** |
| 13 Access · Sign-in | `provider_auth · Claude CLI` Restore access in the terminal to continue. | Do you want to restore access for the pickup check? **Show sign-in steps** or **Leave it waiting** |
| 14 Access · Unavailable | `locked_model · provider access required` The configured model is locked. Check provider access in the terminal. | Should we check why the coupon test can’t use its usual service? **View access steps** or **Leave it waiting** |
| 15 No explanation | `addTargetFiles: ["src/orders/mapper.ts"]` Align serializer with contract v2. | What would change for delivery notes? No explanation yet. Ask for a simpler explanation. |

## Where the words come from

**Today** means the underlying value exists, sometimes only in Core. **New** means an agent must supply text,
or the product must add a way to carry it to Studio. Field names in the New column are design suggestions.
Studio can format dates, names, amounts and known states. It must never invent business impact, causes or choices.

| Sentence or value | Today, by file and field | New or unavailable |
|---|---|---|
| Project, milestone and update time | `studio/src/live/contract.ts` defines `snapshotSchema.project, active, milestones[].name, at, plan.state`. `studio/host/project.ts` maps the active milestone. | Use an owner-facing milestone name if the original is technical. “A smoother checkout” is sample wording. |
| What a customer gets | `studio/host/project.ts` maps `tasks[].title, status, milestone, waiting, reason` from the plan. | **New** supplied `outcomeTitle` when the title names an implementation. Ask for a title if unavailable. |
| Finished work or current work | `studio/src/live/contract.ts` has `tasks[].status` and `lanes[].task, state, step, updated`. `studio/host/project.ts` maps task start and completion events. | **New** `resultSummary` and `workSummary`. Completion alone does not prove release to customers. State “Work finished” unless use or release is confirmed. |
| Expected date | `studio/host/project.ts` maps `planned` from `recommendedModel`. Lane times record activity. | **New** team estimate `expectedAt`, time zone and last update. Show “No finish date yet” if absent or withdrawn. |
| What went wrong | `studio/src/live/Checks.tsx` reads `TaskScore.attempts[].at, pass, class` and event labels. `project.ts` uses blocked task notes or a fallback. | **New** `observedProblem` and confirmed `cause` if known. A failed check alone supports “The team couldn’t confirm this yet.” Keep skipped checks separate. |
| Who is working | `studio/src/live/contract.ts` has `lanes[].role, task, state` and `past[].role, task, result, ended`. | Reviewed job labels and descriptions are new interface copy. Map known roles only. Use “Job not reported” for unknown roles. |
| AI assignment | `studio/src/live/contract.ts` has `roles[].role, provider, model, effort` and `models[].id, provider`. `LiveModels.tsx` checks availability. | No cost or quality promise from a name. Show the configured choice and confirmed availability. |
| Updates and decisions | `studio/host/project.ts` maps `event.at, kind, data.action, data.pass` and `decidedHistory` from plan and lesson records. `contract.ts` has `history[].decision, actor, at, tasks` and `verdicts[]`. | **New** saved owner-facing choice and result text linked to the version. Never attribute an unknown actor to “You”. |
| Waiting count | `studio/src/live/inbox.ts` counts `requests`. `studio/host/project.ts` includes access, human escalations, proposed plan changes and lessons. | **New** combined queue also needs style, explicit release decisions and evidence requiring review. Deduplicate by operation and task or criterion. A paused task alone adds no decision. |
| Original request | `studio/src/live/Details.tsx` shows `RequestCard.title, raised, matched, tasks, reason, change, impact, recommendation, alternatives` from `contract.ts`. | **New** `question` in ordinary language. The technical summary cannot substitute for a question. |
| Two outcomes and buttons | `src/core/tier1-liaison.ts` offers `humanCard.options[].id, label, outcome, recommended` on some escalations. | **New** `yesEffect, noEffect, yesLabel, noLabel` and exact action mapping per version. Explicitly distinguish waiting from rejection. |
| Affected people and risks | `src/core/tier1-liaison.ts` has `symptom, rootCause, blastRadius` on the card and `riskLevel, reasoning` on the evaluation. | **New** reviewed `riskLevel, riskReason, reversibility` for every kind. Include who could lose what and what a reversal leaves behind. Preserve a critical warning and require local review if Core reports critical. |
| Who recommends what and why | `src/core/plan-changes.ts` and `src/core/learnings.ts` record `proposer` or `proposedBy`. Escalations may flag a recommended option. | **New** verified adviser identity or job, recommended choice and `recommendationReason`. A proposer is not necessarily the adviser. |
| Meeting results and quality | `studio/host/project.ts` maps `task` completion and `verify` events. `studio/src/live/contract.ts` holds `verdicts[].criterion, result, at` and proof fields. | **New** confirmed `resultSummary, qualitySummary, openRisk` with evidence references and an as-of date. Say what was checked and what remains unverified. |
| Estimated AI cost | `src/core/scorecard/fold.ts` produces `costSlices[].at, lane, costUsd` through `costSlices(events)`. `home-stats.ts` has `spend.days, weekUsd, unpricedEvents`. | **New** period totals with coverage and task attribution. Money comes from records, never from agent prose. No price means unknown. |
| Copy, access and sending | `studio/src/live/contract.ts` has `sessionSchema.owner, canEdit, providers`. `studio/host/core.ts` rechecks owner and request version. | Copy is local. A simplification request, proof aggregation, business report and unified queue need new support. The sample does not submit real decisions or messages. |

## How each choice is applied

- **Plan changes** use `src/core/plan-changes.ts` fields `change, reason, effects.rewired, taskId`.
  `studio/host/project.ts` adds `check.ok, check.reason` when provided. Keep the current plan on rejection.
  A refused change cannot be approved. Show the verified reason or ask for an explanation.
- **Lessons** use `src/core/learnings.ts` fields `insight, details, role, files, status`.
  Approval supplies guidance for matching future work. Rejection skips that guidance. Retirement does not reverse work.
- **Escalations** use `src/core/tier1-liaison.ts` and `studio/host/project.ts` fields `summary, type, classification`.
  The present host does not carry the full human card. Generic fallback options can be unrelated. Never treat them as
  verified advice. Bind approve and reject to real outcomes before showing them. If there are more than two valid
  options, keep all in details and route to full local review until the author supplies a faithful two-way choice.
- **Style** uses `src/core/style/style-types.ts` fields `rule, status, evidence.count, evidence.files`.
  `style-store.ts` saves `nativ` or `codebase`. `style-slice.ts` guides later work. Explain that guidance in context.
- **Blocked work** uses `src/core/plan-changes.ts` field `change.release` and `src/core/attempts.ts` counters.
  Releasing queues work and can reset attempts for an authorized person. Keep paused rejects the release proposal.
  Never promise an immediate start or a fixed retry count. Preserve the reason entry during local release.
- **Proofs** use `studio/src/live/Proofs.tsx`, `contract.ts` and `src/server/routes/proof-routes.ts`.
  Read `attempt, criteria[].id, text, outcome, reason, stale, review, artifacts`. Check unresolved status as well as
  review eligibility. Pass or fail applies only to that criterion. Keep the optional note of up to 500 characters.
  Recheck changed evidence. Without current evidence, offer a fresh check. The two sample images are mock checkout views.
- **Access** uses `studio/host/project.ts` fields `kind, taskIds, raisedAt, resolvedAt` for `provider_auth` and
  `locked_model`. Open instructions or wait. Never claim that reading instructions restored access.
- **Protection** follows `studio/src/live/ReviewList.tsx` functions `hostOnly, lowRisk` and `studio/host/core.ts`
  functions `pendingItem, decideRequest, forwardDecision`. Keep local-only requests local. The preview stops at the handoff.
  Review one at a time. Eligibility for group approval never establishes business risk. Only show Undo with a valid
  supported operation and deadline, such as the current batch response’s `batchId, undoUntil`.

## Report rules

Use Monday through today and the preceding Monday through Sunday in the project’s stated time zone.
For a milestone, include only attributable work. The preview uses one named milestone. Show the actual dates.
Use the full period history and a risk snapshot for its end. A recent activity feed cannot reconstruct last week.
A rolling seven-day total is different from a calendar week. Count each cost record once. Exclude unpriced records
from the subtotal and state what is missing. With no usable prices show “No cost estimate is available.”
Copy just the title, dates and four sections. Keep private notes, technical details and controls out of the copied text.
If the browser denies clipboard access, select the report in a text box. The owner controls where it goes.

## Technical tools and accessibility

- `studio/src/live/contract.ts` provides `WorktreeView.branch, mergeEligible, mergeBlockedReason`,
  `ChangesReply.files, diff`, `RunTranscriptReply.text`, `LaneTranscriptReply.events` and `LogsReply.log, truncated`.
- `src/app/risk.ts` provides `RiskFile.path, level, reasons[].text` for developer review only.
  `src/core/benchmark.ts` provides `timestamp, summary.passedScenarios, totalScenarios, scenarios[].status`.
  Task first tries come from `TaskScore.firstTry` in `studio/src/live/contract.ts`.
- `src/modules/studio-api/index.ts` exposes provider `label, state, models[].locked`. Reuse approved provider
  screens. Show last checked time and key source only if supplied by the provider integration. Never display the key.
- Keep Tab order aligned with reading order. Use Enter or Space on controls, arrows between tabs and Escape to cancel.
  Keep focus inside dialogs and restore it on dismissal. Allow wrapping, a bottom dock and stacked actions on phones.
  Use visible focus, 44 px targets and at least 4.5 to 1 text contrast. Loading, empty, offline and error are distinct.
  Offline retains saved information and pauses changes. Never repeat an uncertain action automatically.
