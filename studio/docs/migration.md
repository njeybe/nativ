# Migrating from the Core Studio screens

nativ Core still serves its own Studio pages. The Studio host and its PWA cover most of the
same work from a phone or a second screen. This page maps each legacy page and tool to its
place in the PWA. It describes what the code does today.

Status words:

- **Retained** means the PWA has the same screen under the same job.
- **Relocated** means the job moved to another PWA screen.
- **Deferred** means the PWA does not do it yet. Use the Core page.

## Pages

| Legacy page | Status | Where it lives now |
| --- | --- | --- |
| Mission Control | Relocated | **Overview**. The tile layout moved to **Settings → Home layout**. |
| Review | Relocated, in part | **Needs you** in the inspector. See [live monitoring](live-monitoring.md#decide-and-control-as-an-owner). The risk-ranked code changes list stays in Core. |
| Tasks (Board, Flow, Worktrees) | Retained, in part | **Tasks** with the same three tabs. Releasing a blocked task, and merging or removing a worktree, stay in Core. |
| Agents | Retained, in part | **Agents**. A run opens in the inspector. Messaging an agent stays in Core. |
| Transcripts | Relocated | The **Transcript** tab of a task or run, opened from **Agents**, **Tasks** or **Activity**. |
| Benchmarks | Deferred | Per-task results show in the **Checks** tab. The project benchmark page and running a benchmark stay in Core. |
| Models & providers | Retained, in part | **Models** sets roles for future runs. Provider credentials stay on the host. Refreshing the provider list stays in Core. |
| Database | Deferred | Host only. **Settings → Host tools** tells you how to open it: run `nativ studio --legacy` in another terminal, press Ctrl K (Cmd K on a Mac), type Database, choose Go to Database. |
| Customize home | Relocated | **Settings → Home layout**. |
| Settings dialog | Relocated | **Settings → Project settings** and **This browser**. |
| Flow and Worktrees as pages | Relocated | Core still registers both pages, so an old `#flow` or `#worktrees` link opens that page. Only if a page is missing does the link go to Home. Use the Tasks tabs in the PWA. |

## Tools in the Core shell

| Legacy tool | Status | Where it lives now |
| --- | --- | --- |
| Plan run, pause, resume and stop | Relocated | **Plan controls** beside the page title on every page except Settings. Owners only. |
| Claim, run and stop one task | Relocated | **Task controls** in the task inspector. Owners only. |
| Stop chat agents | Relocated | **Plan controls**. It asks for confirmation. |
| Needs-you panel and decisions | Relocated | **Needs you** in the inspector. |
| Bulk review of low-risk items | Relocated | **Needs you**, with a short undo window. |
| Add task | Relocated | **Tasks → Add task** gives the `nativ task add` command to copy. |
| Worktree browsing | Retained, in part | **Tasks → Worktrees** opens a branch's changes or transcript. Merge and remove are Deferred. |
| Merge or remove a worktree | Deferred | Use the Core Worktrees page. |
| Message an agent (inbox) | Deferred | Use the Core page. |
| Usage and spending (usage, detailed telemetry) | Deferred | Use the Core page. |
| Triage run and triage settings | Deferred | Use the Core page. |
| Risk-ranked code changes on Review | Deferred | Use the Core Review page. |
| Release a blocked task | Deferred | Use the Core Needs you panel. |
| Code style decisions | Deferred | Use the Core Needs you panel. |
| Decision digest and its undo | Deferred | Use the Core page. Bulk review in **Needs you** has its own undo. |
| Provider list refresh | Deferred | Use the Core Models page. |
| Run a benchmark | Deferred | Use the Core Benchmarks page. |
| Command palette | Deferred | Not in the PWA. |
| Provider connection and keys | Deferred | Host only, for safety. |
| Database browser, drift and migrations | Deferred | Host only, for safety. |
| Device pairing and revocation | Relocated | **Settings → Devices** connects a phone, lists devices and removes one. Only the owner browser on the computer manages devices. The `pair`, `owner`, `list` and `revoke` commands still work at the `studio>` prompt. |

## Deprecated screens

The Core pages marked Relocated are **deprecated**. They are superseded but still work. Use
either side. Nothing is hidden or turned off.

A page marked Relocated, in part or Retained, in part is not ready for removal. Its Deferred
part exists only in Core.

Removing a legacy page needs explicit owner approval under #64. Until then, Core keeps every
page above.

## Roll back

Go back to the Core pages at any time. Nothing in Core depends on the Studio host.

1. Stop the new Studio. Type `quit` at the `studio>` prompt, press Ctrl+C, or close that terminal.
2. In the project folder, run `nativ studio --legacy`. It opens the Core pages and signs you in.

Stopping the host changes nothing in Core. A restarted host replays no earlier action. Paired
devices must pair again after a restart.
