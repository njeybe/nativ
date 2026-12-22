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
| Review | Relocated | **Needs you** in the inspector. See [live monitoring](live-monitoring.md#decide-and-control-as-an-owner). |
| Tasks (Board, Flow, Worktrees) | Retained | **Tasks** with the same three tabs. |
| Agents | Retained | **Agents**. A run opens in the inspector. |
| Transcripts | Relocated | **Activity**, and the **Transcript** tab of a task or run. |
| Benchmarks | Deferred | Per-task results show in the **Checks** tab. The project benchmark page stays in Core. |
| Models & providers | Retained, in part | **Models** sets roles for future runs. Provider credentials stay on the host. |
| Database | Deferred | Host only. **Settings → Host tools** tells you how to open it. |
| Customize home | Relocated | **Settings → Home layout**. |
| Settings dialog | Relocated | **Settings → Project settings** and **This browser**. |
| Flow and Worktrees as pages | Relocated | Core already sends their old links to Home. Use the Tasks tabs. |

## Tools in the Core shell

| Legacy tool | Status | Where it lives now |
| --- | --- | --- |
| Plan run, pause, resume and stop | Relocated | **Plan controls** above every page except Settings. Owners only. |
| Claim, run and stop one task | Relocated | **Task controls** in the task inspector. Owners only. |
| Stop chat agents | Relocated | **Plan controls**. It asks for confirmation. |
| Needs-you panel and decisions | Relocated | **Needs you** in the inspector. |
| Bulk review of low-risk items | Relocated | **Needs you**, with a short undo window. |
| Add task | Relocated | **Tasks → Add task** gives the `nativ task add` command to copy. |
| Worktree browsing | Retained | **Tasks → Worktrees**. |
| Command palette | Deferred | Not in the PWA. |
| Provider connection and keys | Deferred | Host only, for safety. |
| Database browser, drift and migrations | Deferred | Host only, for safety. |
| Device pairing and revocation | Deferred | Host terminal only. |

## Deprecated screens

The Core pages marked Relocated are **deprecated**. They are superseded but still work. Use
either side. Nothing is hidden or turned off.

Removing a legacy page needs explicit owner approval under #64. Until then, Core keeps every
page above.

## Roll back

Go back to the Core pages at any time. Nothing in Core depends on the Studio host.

1. Stop the Studio host. Type `quit` at the `studio>` prompt, or close that terminal.
2. Open the Core launch link printed by `nativ studio`. If Core is not running, start it with
   `nativ studio` in the project folder.

Stopping the host changes nothing in Core. A restarted host replays no earlier action. Paired
devices must pair again after a restart.
