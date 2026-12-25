# Live monitoring in nativ Studio

Studio is a website on the computer that runs nativ. It follows one project and uses the local
nativ pipeline API. It listens only on `127.0.0.1`. Keep the computer awake and the terminal open
while you use it.

## Start on this computer

From the project directory you want to follow, run one command in one terminal.

```sh
nativ studio
```

The browser opens and signs you in. The sign-in link works until Studio stops, so do not share
it. To open Studio again, press Enter in the same terminal: it prints the same link. If the
browser did not open, Studio prints the link to use.

The default address is [127.0.0.1:4790](http://127.0.0.1:4790). Use `-p` for another port, and
`--no-open` to keep the browser closed. Two projects can be open at once. The second one takes
the next free port. Studio tries each of the next nine ports in turn and stops with a message only when all ten are in use. Press Ctrl+C in the
terminal to stop. Studio stops with it.

Without an interactive terminal, `nativ studio` is read-only. A Studio started this way, for
example by an agent, shows everything and changes nothing. Run `nativ studio` from a terminal on
the computer to make changes.

If the Studio files are missing from the install, `nativ studio` says so and opens the previous
Studio. To open the previous Studio yourself, run `nativ studio --legacy`.

## Read the dashboard

- **Overview** has a check-in line, **Needs you**, **Active agents**, the milestone ring,
  **Recent activity** and **Up next**, and a blocked card.
  - The check-in line counts changes since your last visit on this browser. On a first visit it
    says **First check-in in this browser**. Select it to open **Activity**.
  - **Needs you** shows how many requests wait for you. Select it to open them.
  - **Active agents** lists running agents with their model, task and elapsed time. A running
    task with no matching run shows **No run reported**.
  - **Recent activity** shows the latest events. **Up next** shows queued tasks in the active
    milestone. **View all** opens **Activity** or the queued tasks.
  - The blocked card shows the first blocked task and its reason. With several blocked tasks, it
    shows the count and opens **Tasks** filtered to **Blocked**.
- **Agents** has two tabs: **Run timeline** and **Directory**.
  - **Run timeline** shows a 10, 15 or 30 minute window ending at the latest check. The default
    is 15 minutes. Each run is one bar from its start to its last report. A bar includes any
    pauses. The state shows only the latest report. Runs that ended before the window are not
    shown. A task with no run shows **No run reported**.
  - Missing data shows **Model not reported** or **Role not reported**.
  - Below the timeline, **Next run models** lists the model each role uses on its next run.
    Subagents that follow the Worker default show **Inherited**.
  - **Directory** lists agents and subagents. Its search covers agents, models and tasks.
- **Tasks** has a milestone picker, a status filter and a search for tasks, agents and models.
  Its tabs are **Board**, **Flow** and **Worktrees**. Owners also see **Add task**, which copies
  the `nativ task add` command to run on the computer.
  - **Worktrees** lists the project's worktrees. A read-only Studio does not open it. A row opens the
    task's transcript while it runs, or its changes after it finishes.
- **Activity** has **All** and **Failures** tabs. A **Last 30 minutes** chart and a **By agent**
  list narrow the feed. Select a chart bar or an agent to filter.
  - It shows up to 100 recognized events from the latest 300 Core events. The agent view uses
    Core's 60-minute activity window.
  - A criterion decision shows its pass or fail and **Decided by** the actor. A decision made
    from the CLI shows **Actor unknown**.
- **Inspector** opens beside the page on a wide window and fills the window on a narrow one.
  Open a task, an agent run, a model or **Needs you**. A task or run has six tabs: **Overview**,
  **Transcript**, **Changes**, **Checks**, **Evidence** and **Decisions**. The link keeps the
  tab, so a reload or a pasted link opens the same view. Escape or Back returns to the page.
- **Evidence review** in task details needs a connected Studio that can make changes. A read-only
  Studio, or one that is offline, sees why instead of the decision controls ("Read-only. To review
  evidence, run nativ studio in a terminal." or "Reconnect to review evidence."). On reconnect Studio loads current evidence
  again before you can decide. A stale manual criterion offers **Pass** and **Fail** with a
  note. A stale automated check asks for a rerun instead.
- **Models** shows the **Worker default** card and the roles in three groups: **Agents**,
  **Custom** and **From Worker**. Select a role to open its editor, then use **Save for future
  runs**. A change applies to future runs only. Core routes documenter tasks to Documenter and
  other project tasks to Worker.
  - **By provider** counts how many roles are assigned to each provider. It does not show
    whether a provider is connected.
  - When no provider is connected, Models says **No provider connected.** and asks you to
    connect one on this computer.
  - When no model can be chosen, Models says **No models available.** and asks you to check
    providers on this computer.
  - When the provider list fails to load, Models says **Couldn't load providers.** Assignments
    stay visible, model changes are paused, and **Refresh** reloads the snapshot.

## Decide and control

Only a connected Studio that can make changes shows these controls. A read-only or offline
Studio shows why they are off.

- **Needs you** lists open requests: review escalations, plan changes and lessons. **Approve**
  or **Reject** shows a confirmation first. Leaving keeps the request pending. Low-risk lessons
  and plan changes can be approved together, with a short undo window.
- Each request carries a version stamp. If the request changed after you opened it, the host
  and Core refuse the decision with "This request changed. Review it again." Reopen it and
  decide again. This includes escalations, whose stamp is a hash of the escalation.
- Access, credential and other sensitive requests show **Review on host** and are decided only
  at the computer's terminal or in Core's own pages.
- **Plan controls** sit beside the page title on wide screens. They show **Run plan**, **Pause
  plan** or **Resume plan**, and a menu for **Stop plan** and **Stop chat agents**. On narrower
  screens one status button opens that menu. Plan controls are not shown on Settings. **Stop
  chat agents** asks all chat agents to stop and leaves the plan running. Both stops ask for
  confirmation.
- **Task controls** in a task's inspector offer **Claim task**, **Run task** and **Stop task**
  for that one task. Claim and run need a queued task with no unfinished dependencies. Stop
  needs a running task.
- If a reply is lost, Studio says so and refreshes. Check the latest activity before you try
  again. Studio never repeats a control on its own.

## Settings

**Settings** is the sixth destination, from the gear. It has three groups.

- **This browser** holds appearance for this browser.
- **Project** holds **Project settings** and **Home layout**. Project settings are numbers
  such as parallel tasks, check timeouts and activity retention. Each has a range that Core
  also enforces. Saving asks you to confirm, because changes apply to everyone. Home layout
  chooses the tiles and density of the Core home page. Read-only and offline Studios only read.
- **Host tools** lists what opens only on the computer. That is database browsing, record
  edits, provider credentials and sensitive decisions. It shows how to open the database: run
  `nativ studio --legacy` in another terminal, press Ctrl K (Cmd K on a Mac), type Database and
  choose **Go to Database**.

Opening Settings keeps the search text. Returning to Tasks, Activity or Models shows it again.

For the Core pages these screens replace, see [the migration table](migration.md).

Studio checks the foreground project every five seconds. The role and provider lists can be
cached for 30 seconds. A save checks the current assignment, model availability, project and
sign-in again. If the response is lost, Studio requests the latest state and never
automatically repeats the save. Core owns the final settings. Sensitive requests still
require action on the computer. The page exposes no shell or file operations. Its only task
controls are claim, run and stop for one task, and the plan controls above.

## When data is missing

The banner at the top of the page says what failed. Saved data stays readable, and changes are
paused until the connection is back. Select **Try again** after you fix the cause.

| What you see | Why | What to do |
| --- | --- | --- |
| **Can't reach the Studio host.** | The page cannot reach the Studio host on this computer. | Check that `nativ studio` is still running in its terminal. If it stopped, run `nativ studio` again. |
| **Studio can't reach nativ Core.** | The host runs but Core does not answer. | Look at the terminal where `nativ studio` runs. If it shows an error or stopped answering, press Ctrl+C and run `nativ studio` again. |
| **Core changed while Studio was open.** | Core was replaced by a version that this Studio cannot use. | Restart `nativ studio` with the version of nativ that runs Core. |
| **Studio has been updated.** | This browser is using an older copy of Studio. | Select **Reload Studio**. The browser loads the version on the host. |
| **Couldn't load the project.** | The host sent data Studio cannot read. | Select **Try again**. If it repeats, check the host terminal for errors. |
| **Open Studio again.** | The Studio host stopped, so its sign-in ended. A link from an earlier start does not work. | Run `nativ studio` in your project folder. Still running? Press Enter in its terminal. An old tab still signs in by itself. |

## Security

Studio runs on this computer only. It listens on `127.0.0.1`, and the sign-in lives in
this browser. Do not publish its port, and do not put it behind a tunnel or a shared address.

A session and the sign-in link last until Studio stops, and both live in host memory. A host
restart needs a new sign-in: run `nativ studio` again. Session cookies are HTTP-only and have no expiry. Core's launch key, provider credentials, raw logs,
commands and transcripts stay on the computer.

Use an isolated project for real writes and checks.

## For Studio developers

This flow runs the host from source, in the `studio/` folder of the nativ repository. It needs
Node.js 22.18 or later, and Core in a second terminal, started from the project you want to
follow.

```sh
nativ studio --legacy --no-open
```

Keep that terminal open. In `studio/`, install once and rebuild after source changes.

```sh
npm ci
npm run build
npm run host
```

This flow prints the sign-in link. Use it only in the terminal on the computer.
For other ports, use `npm run host -- --core-port 4983 --port 4790` with the numbers changed to
match.

## Verify a setup

Open the project with `nativ studio`. Compare the active milestone and agents with Core, then
stop the Core process and confirm that the page shows the saved timestamp and read-only
controls. Restart Core and confirm that the page returns to live data.
