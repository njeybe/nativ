# Studio live states · Issue #64 · Milestone B

[Review the frames](../design/live-states.html) · Choose a scenario or switch themes. Desktop images are 1440 px wide and phones are 390 px wide. Each pair uses the section anchor as its filename suffix. Tall captures include the whole scroll area and dock.
All values in the review are illustrative. The live app must render validated data only. The approved pages and timeline layout stand.

**Status: approved design spec.** The shipped live screens follow it. Where the shipped behavior
differs, this list wins:

- Version signals exist. The host sends a browser-outdated reply when this browser's client is too
  old. It sends a core-incompatible reply when a replaced Core fails the Studio check. The
  connection rules below describe both cases.
- Provider state exists. The snapshot carries the provider read result. Models shows **No provider
  connected.** or **Couldn’t load providers.** from that result, not from the model list alone.
- The run timeline draws one plain bar per run, from start to last report. The phase intervals and
  checking bands in this spec are not drawn. Overview's active rows show a short segmented track.

## Shared rules

- Use StudioShell, Navigation, the approved page grids, Inter, Mark or RoleMark, Lucide and current tokens.css. Dark by default. Solid --surface panels on --canvas. Glass only on navigation and controls. No gradients.
- Use --ink, --soft, --blue (neutral in both themes), --accent for focus and --line for selection. Teal means success or connected, coral means failure or blocked, gold means waiting or attention. Always include a text equivalent.
- Above 1000 px use the sidebar. At 681–1000 use the rail. At 320–680 use the existing five-item dock and stack cards. Reserve the dock height, bottom inset and scroll padding. Keep 44 × 44 px minimum hit areas. Wrap text before shrinking controls.
- Use Sheet or Inspector beside the page and full-screen on phones. Dialog restores focus on close. Keep current tab, scroll, query and scope when returning. Use polite status announcements for changes, never for each poll.
- In this spec, data fields belong to session.snapshot unless qualified. A connected owner requires useMonitor.status === 'live', an unexpired session.owner and an online device. Only model editing additionally requires session.canEdit.
- Extend PlanControls and StudioShell. The only new shared component is ProjectStamp, reused in the sidebar and narrow header. Other states compose the existing kit.

## Live controls

| Trigger | Exact text and behavior | Desktop and phone |
| --- | --- | --- |
| Valid snapshot | ProjectStamp shows “{project}”, “Updated {time(at)}” and IconButton “Refresh project” calling refresh(). Show full local date and project name on focus or tap. | Under wordmark in sidebar. Below title on rail and phone. Truncate long names with ellipsis, keep refresh visible. |
| Connected Studio that can change things, outside Settings | PlanControls uses “Plan idle” → “Run plan”, “Plan running” → “Pause plan”, “Plan paused” → “Resume plan”. Use plan.state independently of task counts. | Beside title. Wide screens expose “Run”, “Pause” or “Resume” plus disclosure. Rail and phone use the status as a single disclosure. Open a compact desktop menu or bottom-aligned Dialog on phones. |
| plan.afterStep === true | “Plan pausing after this step”. Suppress repeated Pause. | Same slot. Wrap long state at small widths. Current host does not emit afterStep. |
| plan.state === 'stopping' | “Plan stopping”. No run, pause, resume or repeat stop. | Keep disclosure for “Stop chat agents”. |
| Running or paused | “Stop plan” opens Dialog “Stop plan?” with “Stop the plan queue. Chat agents and independent background runners keep running.” | “Cancel” and “Stop plan” on both. Recheck state before sending. |
| Any connected Studio that can change things, with plan controls | “Stop chat agents” opens “Stop chat agents?” with “All chat agents will be asked to stop. The plan and background runners keep running.” | “Cancel” and “Stop chat agents”. Never infer availability from lanes. |
| Busy or uncertain outcome | Disable duplicate submits until refresh. “Reply lost. Check the latest activity before trying again.” | Inline Notice on both. Never replay a write. |
| Overview | Reuse checkin. “{changes(baseline, snapshot)} since {time(baseline.at)}” opens Activity. Missing, first or different project/device baseline gives “First check-in in this browser”. | Left in meta row. First full tap row below ProjectStamp on phone. Freeze baseline for this visit. |
| Overview inbox | “Needs you {N}” opens requests Inspector even at zero for history. N = inbox(snapshot).count including unmatched and sensitive items. “No decisions waiting” inside if empty. | Opposite check-in or next phone row. Neutral zero, gold nonzero. Blocked counts stay separate. Sensitive requests use “Review on host”. |
| Settings | SettingsButton gear “Settings” opens live Settings. “Done”, Esc, Ctrl/⌘ comma or phone swipe right return to previous page. | Sidebar footer beside source menu. Phone header after Search. In Settings use Done in the header, no plan actions and no selected dock destination. |

## Tasks

- LiveTasks owns the URL scope, filter and selected tab. Reuse approved TaskList and TaskRow for “Board”, TaskFlow with TaskDependencies styling for “Flow”, and Worktrees for “Worktrees”. Use Tabs with line indicators in one row.
- Above Board and Flow use FilterSelect “Milestone”. Show “All milestones” for empty scope or “{id} · {name}” plus “ (archived)” where applicable. Honor explicit scope including all. Otherwise choose the usable active milestone, falling back to all.
- Desktop shows the unfiltered scope strip and “{done} of {total} done” beside the picker. Omit at zero total. Phone keeps picker and “Add task” on one line. Full titles in native picker.
- DashboardSearch “Search tasks, agents, models” in header, Ctrl/⌘ K to focus. Phone magnifier expands a 16 px search field below the project line. Match title, ID, role and applicable model, ignoring case and leading #.
- FilterSelect “Filter tasks” sits beside tabs. Options “All statuses”, “Blocked”, “Running”, “Queued”, “Done”, “Dropped”. Use a 44 px filter icon on phones, replacing it with the chosen status when active. Wrap the control below if necessary.
- Preserve query and filter across Board and Flow. Blocked first, then Running and Queued. “Show {N} completed tasks” expands Done. Expand automatically for searches, Done filter or all complete. Dropped remains discoverable outside progress.
- In Flow, keep both ends when one matches. “Outside the current snapshot” for missing prerequisite. “No pending dependencies” for independent tasks. Stack linked rows on phones.
- A connected Studio that can make changes, on Board or Flow, gets AddTask Dialog “Add task”. “Ask the architect to plan the task, or run this command on the host. Replace the title first.” Show selectable `nativ task add "Task title"`, “Copy command”, “Done”. No remote creation.
- Worktrees is project-wide. Hide task filters, search and Add task while selected. A connected Studio that can change things loads the existing worktrees detail read. “No worktrees available” only on successful empty reply. Running task opens Transcript, finished opens Changes. Offline shows “Reconnect to view worktrees.”

## Connection and compatibility

- Priority on snapshot read is rejected or expired session, confirmed version failure, unavailable snapshot, then live with any section failures. A write conflict never identifies a version problem.
- Checking with no session uses Connect and Skeleton “Checking connection”. With a saved session show “Syncing” and “Checking connection…” without writes. A rejected snapshot (401, 403, 409) or expiry clears saved data and returns to “Pair this device”.
- For an outage, keep only the valid in-memory or saved session. Show “Offline”, “Saved {stamp(at)}”, “Plan was {state}” if recorded, “Saved activity” and “Last known runs”. Freeze all charts and durations at at. Never show a stale pending count as current.
- Set age from now minus at, updating each minute. “Snapshot from {age} ago. Changes are paused.” Examples “less than a minute”, “12 min”, “3 hours”, “2 days”. For clock skew show the absolute timestamp instead. Never invent an age without a snapshot.
- Shared Notice below title, above cards. Place “Try again” on the right or below its message on phones. On no data use centered Connect Card, fluid on phones. Retry reads only. Resume changes only after a fresh valid session, permissions and relevant details.

| Trigger | Exact message and action |
| --- | --- |
| Offline event, unreachable host or timeout with snapshot | “Can’t reach Studio.” + age line + “Try again”. Preserve browsing, filters and saved request summaries. |
| Same without a snapshot | “Can’t reach Studio.” “No saved project in this browser. Changes are paused. Check your connection to Studio.” “Try again”. No shell or fake project. |
| Host answers snapshot with Core-specific 503 | “Studio can’t reach nativ Core.” + age line + “Try again”. Without saved data use “No saved project in this browser. Changes are paused.” in Connect. Preserve the ApiError cause in useMonitor. |
| Unclassified read or validation failure | “Couldn’t load the project.” Same retry and saved-data rules. A 502 alone does not prove incompatibility. |
| Confirmed incompatible replacement Core | Connect Card “Core changed while Studio was open.” “This version of Studio can’t work with the new Core. Changes are paused.” One instruction, “On the host, restart nativ studio with the version of nativ that runs Core.” |
| Confirmed older browser client | Connect Card “Studio has been updated.” “This browser is using an older version. Reload to use the version on the host.” One button “Reload Studio” loads the current app shell. Avoid automatic reload loops. |

Both version screens replace the dashboard at either width. Neither condition is encoded today. Core compatibility is checked at host startup. Runtime Core revalidation and an explicit browser compatibility signal are required. Never infer either from a network failure, a stale task, malformed JSON or a missing field.

## First use and empty results

Use EmptyState in the affected Card or TabsContent. Retain useful neighbors, current search controls and tabs. Center in the panel on desktop, shorten vertical padding on phones. Never use an empty result for pending or failed reads.

| Data condition | Component, copy and behavior |
| --- | --- |
| No milestones or tasks | Overview progress area “No milestones yet” and “Ask the architect to create a plan on the host.” “View tasks”. Collapse duplicate empty cards. Retain any actual agents, activity or requests. |
| Tasks scope has no tasks, unfiltered and unarchived | TaskList “No tasks yet” and “Ask the architect to plan your first task.” Keep Add task for a Studio that can change things. |
| Milestones exist, active missing, unknown, archived or completed without open work | ReleaseProgress “No active milestone” and “Choose a milestone to see its tasks.” “All milestones” opens Tasks without a scope. Keep explicit completed selections available. |
| Selected milestone archived and no returned tasks | “Milestone archived” and “No tasks from this milestone are in the snapshot.” “Show all tasks” resets scope and filters. If rows exist, keep them with archive label. |
| Nonempty scope excluding Dropped, every remaining task Done | “All tasks complete”. Expand rows, show 100% on Overview for the applicable milestone. Never infer release completion time or global queue status. |
| No lanes or past runs and no Running task | ActiveAgents “No runs reported” and, when true, “The plan has {N} queued tasks.” RunTimeline “No runs reported” and “Agent runs will appear here when they start.” Both link “View tasks”. Preserve Directory and NextModels. |
| Past runs exist, none working or checking | “No agents running”. Keep finished results in Agents. Empty Up next uses “No queued tasks”. If the selected time window alone is empty, say “No runs in this window”. |
| No events or verdicts | ActivityHistory and WorkFeed “No recent activity”. Full page adds “New events will appear here.” Hide empty EventChart and By agent. Phone keeps agent filter. |
| Underlying data exists but filters exclude all | TaskList “No matching tasks”, ActivityHistory “No matching events” or AssignmentGroup “No matching roles”. “Try another search or clear your filters.” “Clear filters” resets query and local filters, preserving tab and milestone. AgentDirectory “No matching agents”, “Try another search.” and “Clear search”. |
| roles empty | Models “Model settings unavailable” and “Check model settings on the host.” “Refresh”. No made-up defaults. Keep Settings and task history available. |
| Live owner, roles present, models empty or canEdit false, no more precise signal | Models Notice “No models available.” “Check providers on the host to change models.” Keep AssignmentGroup and “View default”. |
| Live owner, roles present, no providers field yet | Models Notice and locked text “Checking which models are available.” No title. Keep AssignmentGroup and “View default”. With no roles, Models stays “Model settings unavailable”. |
| Explicit successful provider read confirms zero connected | “No provider connected.” “Connect a provider on the host to change models.” Host signal required. Never infer from models.length alone. |
| Settings first visit | AppearanceCard defaults to Dark. Retain This browser, Project and Host tools. Skeleton while loading, never populate fields with demo values. |

## Partial data

- A valid snapshot stays live. Place a Notice inside only the affected card, beside its heading on desktop or below on phones. Keep read-only data, suppress dependent writes. Clear the notice after a successful read.
- Confirmed provider failure uses “Couldn’t load providers.” “Assignments are still visible. Model changes are paused.” “Refresh”. This requires host source health. Today failures and zero available models share the empty catalog. Use the generic owner wording until distinguishable. Lists may be cached for 30 seconds.
- LiveSettings failed settings or home request uses “Could not load project settings.” or “Could not load Home layout.” and “Reload” for that section only. Offline with no values uses “Reconnect to load project settings.” or “Reconnect to load the Home layout.”
- AgentIdentity and TimelineRow keep null past.role as “Role not reported” with no role icon. Null recorded model uses “Model not reported”, null effort uses “Not reported” in details and no bars. A Running task with no matching lane uses “No run reported”. No invented timeline.
- Events with null verdict.actor use “Actor unknown”. Otherwise “Decided by {actor}”. Keep result, task and time.

## Read-only access

When live and session.owner is false, show “Read-only” in the source menu and a plain eye with “Plan {state}” instead of the disclosure. Keep refresh, search, tabs, filters, navigation and inspection. Same permissions for deep links and phone sheets.

| Page | Visible behavior |
| --- | --- |
| Overview | Needs you opens pending summaries and history. No approve, reject, bulk or undo. “Read-only. To decide requests, run nativ studio in a terminal.” |
| Agents | Inspect timelines, assignments and summaries. No private logs. “Read-only. To view transcripts, run nativ studio in a terminal.” |
| Tasks | No Add task, claim, run or stop. Worktrees tab says “Read-only. To view worktrees, run nativ studio in a terminal.” “You can still browse Board and Flow.” No private detail fetch. |
| Activity | Keep feed, filters and linked summaries. For evidence use “Read-only. To review evidence, run nativ studio in a terminal.” No decisions or proof downloads. |
| Models | “View only”, “Read-only. To change models, run nativ studio in a terminal.” and “View default”. No edit or save. Read-only catalog is deliberately empty. |
| Settings | “Read-only. To change project settings, run nativ studio in a terminal.” Show fetched project values without editable fields. “Read-only. To view or change the Home layout, run nativ studio in a terminal.” Keep local appearance. |

## Approved values and data limits

- No release/version entity, plan-existence flag, release completion time or total historical run count. Use reported milestone name and ID. Host may choose a fallback active ID. Distinguish no returned data from a file that never existed.
- ReleaseProgress uses Done divided by all non-Dropped tasks in scope. Counts, chart ticks and status links derive from those same rows. No percentage with a zero denominator. No diff baseline supplied by Core. Use changes() against the previous same-project session snapshot.
- Retain RunTimeline and TimelineRow with 10, 15 and 30 minute windows ending at snapshot.at. Current lanes have started, updated, state and step. Past runs have started, ended and result. Clip spans to the window. Keep actual timestamps in details. Never extend a stale lane to now.
- No phase intervals or event lane IDs. Only infer a phase or failed-check marker from explicit matching evidence with a unique task, role and time interval. Never infer continuous checking from a verifier role. For ambiguous spans use “Start to last report”, “Last report” and “A bar includes any pauses. The state shows the latest report only.” Keep approved axes and row interaction.
- Activity merges events and verdicts by time. The host reads a 60 minute window, capped at 300 raw events, and returns up to 100 recognized events and 100 verdicts. Charts summarize returned records only. No exact lifetime totals. Use model or run links only for unambiguous matches.
- Task rows use planned only for Queued, recorded lane or past model otherwise. No failure count, detailed retry history or arbitrary dependency graph in the snapshot. Use reason and waiting IDs. Never substitute future assignments for run records.
- No fixed 16-role directory or independent specialty overrides. Use roles and observed specialties via inheritedRoles(). Missing assignment model means “Provider default”. Scope future changes to the project. Use catalog efforts only. Provider counts reflect assignments, never connectivity.
- Session supplies access and expiry. Settings, Home layout, worktrees, proofs, transcripts, checks and changes need their existing separate reads. No offline detail placeholders posing as data. Saved catalogs are stripped. Older saved sessions can lack plan or past runs. Hide unsupported plan state instead of presenting the schema’s idle default as observed.

