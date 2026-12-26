# Migrating from the Core Studio screens

nativ Core still serves its own Studio pages, which `nativ studio --legacy` opens. They are
deprecated: each page shows one line saying so, and each still works. The Studio host on this
computer covers most of the same work from a second window. This page maps each legacy page and
tool to its place in Studio, and lists the eleven jobs of [#104](https://github.com/njeybe/nativ/issues/104).
It describes what the code does today.

Status words:

- **Retained** means Studio has the same screen under the same job.
- **Relocated** means the job moved to another Studio screen.
- **Deferred** means Studio does not do it yet. Use the Core page.

## The eleven jobs of #104

Issue #104 asked for a decision on each job: build it in the new Studio, keep it on the computer
only, or drop it. This is where each one is now.

| Job | Where it is now |
| --- | --- |
| Merge or remove a worktree | Relocated. **Settings → Technical → Worktrees** merges and removes. A worktree whose task is running cannot be removed. |
| Message an agent | Relocated. **Agents → Directory** opens an agent, where you can send it a message. |
| Release a blocked task | Relocated. When Core proposes a release, it shows in **Needs you** as one decision. Approve sends the release; reject keeps the task paused. |
| Usage and spending | Relocated. **Settings → Technical → Usage**. |
| Triage run and triage settings | Relocated. **Settings → Technical → Triage**. |
| Risk-ranked code changes | Relocated. **Settings → Technical → Code changes and file risk**. |
| Code style decisions | Relocated. They show in **Needs you** as decisions. |
| Decision digest and its undo | Relocated. **Activity → Past decisions** lists the digest and undoes a decision where Core still allows it. Undo for a batch of low-risk approvals is in **Needs you**. |
| Provider list refresh | Relocated. **Settings → Technical → Providers and keys** has **Refresh all**, and each provider row refreshes on its own. |
| Benchmarks page and running a benchmark | Relocated. **Settings → Technical → Benchmarks** runs a benchmark after a confirmation. |
| Command palette | Relocated. **Ctrl K** (**Cmd K** on a Mac) opens **Find a page** on every page. |

Two of the three host-only tools in #104 stay on the computer, as the next section says. Provider
connection and keys no longer do: a key is added, replaced or removed in Studio with a code from
the terminal. See [live monitoring](live-monitoring.md#provider-keys).

## Pages

| Legacy page | Status | Where it lives now |
| --- | --- | --- |
| Mission Control | Relocated | **Overview**. The tile layout moved to **Settings → Home layout**. |
| Review | Relocated, in part | **Needs you** in the inspector. See [live monitoring](live-monitoring.md#decide-and-control). The risk-ranked code changes list is under **Technical**. |
| Tasks (Board, Flow, Worktrees) | Retained, in part | **Tasks** with the same three tabs. Releasing a blocked task is a **Needs you** decision. |
| Agents | Retained, in part | **Agents**. A run opens in the inspector. Messaging an agent is in **Agents → Directory**. |
| Transcripts | Relocated | The **Transcript** tab of a task or run, opened from **Agents**, **Tasks** or **Activity**. Raw logs are under **Technical**. |
| Benchmarks | Relocated | Per-task results show in the **Checks** tab. The benchmark list and running a benchmark are under **Technical → Benchmarks**. |
| Models & providers | Retained, in part | **Models** sets roles for future runs. Provider keys and sign-in are under **Technical → Providers and keys**, and so is the provider list refresh. |
| Database | Deferred | Host only. **Settings → Technical → Database and previous Studio** tells you how to open it: run `nativ studio --legacy` in another terminal, press Ctrl K (Cmd K on a Mac), type Database, choose Go to Database. |
| Customize home | Relocated | **Settings → Technical → Database and previous Studio** has the Home layout. |
| Settings dialog | Relocated | **Settings → Technical → Project limits** and **Settings → Appearance**. |
| Flow and Worktrees as pages | Relocated | Core still registers both pages, so an old `#flow` or `#worktrees` link opens that page. Only if a page is missing does the link go to Home. Use the Tasks tabs in Studio. |

## Tools in the Core shell

| Legacy tool | Status | Where it lives now |
| --- | --- | --- |
| Plan run, pause, resume and stop | Relocated | **Plan controls** beside the page title on every page except Settings. Owners only. |
| Claim, run and stop one task | Relocated | **Task controls** in the task inspector. Owners only. |
| Stop chat agents | Relocated | **Plan controls**. It asks for confirmation. |
| Needs-you panel and decisions | Relocated | **Needs you** in the inspector. |
| Bulk review of low-risk items | Relocated | **Needs you**, with a short undo window. |
| Add task | Relocated | **Settings → Technical → Add task** gives the `nativ task add` command to copy. |
| Worktree browsing | Relocated | **Tasks → Worktrees** opens a branch's changes or transcript. Merge and remove are under **Settings → Technical → Worktrees**. |
| Merge or remove a worktree | Relocated | **Settings → Technical → Worktrees**. |
| Message an agent (inbox) | Relocated | **Agents → Directory**. |
| Usage and spending (usage, detailed telemetry) | Relocated, in part | **Settings → Technical → Usage**. The detailed telemetry page stays in Core. |
| Triage run and triage settings | Relocated | **Settings → Technical → Triage**. |
| Risk-ranked code changes on Review | Relocated | **Settings → Technical → Code changes and file risk**. |
| Release a blocked task | Relocated | A **Needs you** decision. |
| Code style decisions | Relocated | **Needs you**. |
| Decision digest and its undo | Relocated | **Activity → Past decisions**. |
| Provider list refresh | Relocated | **Settings → Technical → Providers and keys**. |
| Run a benchmark | Relocated | **Settings → Technical → Benchmarks**, after a confirmation. |
| Command palette | Relocated | **Ctrl K** (**Cmd K**) opens **Find a page** everywhere. |
| Provider connection and keys | Relocated | **Settings → Technical → Providers and keys**. A key change needs the code shown in the terminal. |
| Database browser, drift and migrations | Deferred | Host only, for safety. See the previous Studio. |

## What stays on the computer only

Three tools open only in the previous Studio, on this computer: the database browser, schema
drift and migrations. Studio shows how to reach them under **Settings → Technical → Database and
previous Studio**. Nothing else is host-only.

## Deprecated screens

The Core pages are **deprecated**. Each still works, and each shows one line saying so. Use
either side. Nothing is hidden or turned off.

A page marked Relocated in part or Retained in part is not ready for removal. Its Deferred part
exists only in Core.

Removing a legacy page needs explicit owner approval in issue #104. Until then, Core keeps every
page above and `nativ studio --legacy` keeps working.

## Roll back

Go back to the Core pages at any time. Nothing in Core depends on the Studio host.

1. Stop the new Studio. Press Ctrl+C, or close that terminal.
2. In the project folder, run `nativ studio --legacy`. It opens the Core pages and signs you in.

Stopping the host changes nothing in Core. A restarted host replays no earlier action.
