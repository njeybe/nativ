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
the next free port. Studio tries each of the next nine ports in turn and stops with a message
only when all ten are in use. Press Ctrl+C in the terminal to stop. Studio stops with it.

Without an interactive terminal, `nativ studio` is read-only. A Studio started this way, for
example by an agent, shows everything and changes nothing. Run `nativ studio` from a terminal on
the computer to make changes.

If the Studio files are missing from the install, `nativ studio` says so and opens the previous
Studio. To open the previous Studio yourself, run `nativ studio --legacy`. The previous Studio
still works and shows one line saying it is deprecated. See [the migration guide](migration.md).

## The pages

Studio has five pages in the sidebar or dock and a gear for Settings. Each page answers one
question for the owner.

| Page | Owner's question | What it shows |
| --- | --- | --- |
| Overview | What needs me today? | A weekly report with **Needs you**, **Finished**, **In progress**, **At risk** and **Cost**, then **Latest activity**. **Weekly report** opens the report. |
| Agents | Who is doing what? | Each job with its current or last task and a plain status. An agent can be messaged from **Directory**. |
| Tasks | What will customers get? | Tasks in plain names, with the three tabs **Board**, **Flow** and **Worktrees**. Blocked work and work waiting on someone come first. |
| Activity | What changed? | Three tabs: **Updates**, **Past decisions** (with undo where Core still allows it) and **Reports** (with **Copy report**). |
| Models | Which AI does each job? | The job, the current choice and the note that a change applies to future work and may change cost. |
| Settings | Where are the settings? | Your project name, **Appearance** (kept in this browser), and one row, **Technical**. |

**Needs you** is a page of questions, not a list of raw requests. Open it from Overview or the
sidebar. Each question has a decision card (see below).

Overview and each list keep their filters and search while you move to Settings and back.

- A failed check can block work without creating a decision for the owner.

## Read the work

- **Tasks** shows the milestone picker, the status filter and a search for tasks, agents and
  models. **Add task** is in the Technical area. It copies the `nativ task add` command to run on
  the computer.
- **Agents** has two tabs: **Run timeline** and **Directory**.
  - **Run timeline** shows a 10, 15 or 30 minute window ending at the latest check. The default
    is 15 minutes. Each run is one bar from its start to its last report. A bar includes any
    pauses. The state shows only the latest report. Runs that ended before the window are not
    shown. A task with no run shows **No run reported**.
  - Missing data shows **Model not reported** or **Role not reported**.
  - Below the timeline, **Next run models** lists the model each role uses on its next run.
    Subagents that follow the Worker default show **Inherited**.
  - **Directory** lists agents and subagents. Its search covers agents, models and tasks. Open
    an agent to send it a message.
- **Activity → Updates** shows up to 100 recognized events from the latest 300 Core events. A
  decision shows its result and **Decided by** the person who made it. A decision made from the
  terminal shows **Actor unknown**.
- **Activity → Reports** prints results, quality, cost and open risks for a period, with **Copy
  report**. The report is built from stored records.
- **Inspector** opens beside the page on a wide window and fills the window on a narrow one.
  Open a task, an agent run, a model or **Needs you**. A task or run has six tabs: **Overview**,
  **Transcript**, **Changes**, **Checks**, **Evidence** and **Decisions**. The link keeps the
  tab, so a reload or a pasted link opens the same view. Escape or Back returns to the page.
- **Models** shows the **Worker default** card and the roles in three groups: **Agents**,
  **Custom** and **From Worker**. Select a role to open its editor, then use **Save for future
  runs**. A change applies to future runs only.
  - When no provider is connected, Models says **No provider connected.** and asks you to
    connect one on this computer.
  - When no model can be chosen, Models says **No models available.** and asks you to check
    providers on this computer.
  - When the provider list fails to load, Models says **Couldn't load providers.** Assignments
    stay visible, model changes are paused, and **Refresh** reloads the snapshot.

## The decision card

Each request in **Needs you** is a card with one question in plain words. The card keeps the
owner's decision short:

- **If you say yes** and **If you say no** state what each choice changes.
- **Risk** shows a word and a reason, and whether the change can be undone.
- **Advice** names the supported recommendation. It is shown when it is present. A recommended
  choice gets the primary button, but nothing is chosen automatically.
- The two buttons name the actions, for example **Wait for the fix** or **Let receipt work start**.
  Choosing one opens a confirmation that starts on **Cancel**. Escape or Cancel goes back
  without a decision.
- A request with no plain explanation says **There’s no plain explanation yet.** It offers
  **Ask for a simpler explanation**, which sends a new request to the author. It approves and
  rejects nothing.
- A request that changed after you opened it is refused. Reopen it and decide again.
- **Technical details** is one closed disclosure. It holds the project, time, the original
  title and task links, the reason, the change, the impact, the original recommendation and the
  alternatives. Opening it shows only that record. A key or a raw protected record never appears
  there.

Access and credential requests show **Review on host** and are decided only at the computer's
terminal or in Core's own pages.

## Technical

**Settings → Technical** is one closed area behind the gear. It opens on a list of tools. Close
tools returns to Overview. It never adds a page to the sidebar, and it changes no other page.

| Tool | What it does |
| --- | --- |
| Worktrees | Lists the worktrees. Merge a ready worktree into main, or remove one that is not running. |
| Code changes and file risk | Lists the files that need review first, by risk. |
| Usage | Shows tokens and estimated cost by day, model and role. |
| Benchmarks | Shows first tries by milestone and the latest benchmark report. **Run benchmark** asks first. |
| Transcripts and raw logs | Reads the steps and output of a run. |
| Agent run timeline | Shows when each agent ran and the models it used. |
| Providers and keys | Connects the AI tools and keys this project uses. **Refresh all** reloads the list. See [provider keys](#provider-keys). |
| Triage | Lets Studio sort waiting problems and settle what it can. |
| Project limits | Sets how long checks and reviews may run, and how much history is kept. |
| Database and previous Studio | Explains how to open the database and the previous Studio, and sets the Home layout. |
| Add task | Asks the architect to plan a task, or gives one command to run in the terminal. |

The Technical area keeps its current permissions. A read-only or offline Studio sees why a
control is off.

Find a tool with **Ctrl K** (**Cmd K** on a Mac) by its name. Each tool appears under
**Technical tools** with **Settings → Technical** beside it.

## Find and move

- **Ctrl K** (**Cmd K** on a Mac) opens **Find a page** on every page. It finds pages, reports,
  waiting decisions by their question, tasks by their plain or technical name or number, and
  **Refresh project**. It never changes work.
- **/** focuses the search on **Tasks** when no text field has focus.
- An opened task shows its plain words first. The technical part stays closed behind it, so a
  reader sees the outcome and the next choice before the internal detail. The technical part
  sits in a closed **Technical details** section below it, with links to **Runs** and **Changes**.

## Decide and control

Only a connected Studio that can make changes shows these controls. A read-only or offline
Studio shows why they are off.

- **Needs you** lists open requests: review escalations, plan changes, lessons, style rules and
  screen checks. **Approve** or **Reject** shows a confirmation first. Leaving keeps the request
  pending. Low-risk lessons and plan changes can be approved together, with a short undo window
  that shows **Undo until** and the time.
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

## Provider keys

Only the owner can change a key, and only at the computer where `nativ studio` runs. Open
**Settings → Technical → Providers and keys**, choose the provider, and select **Add key** or
**Replace key**. Paste the key into the field. The key is never stored in the browser, and the
field is cleared after the change. Studio then asks for a code:

1. Studio prints one line in the terminal where `nativ studio` runs:

   ```text
   Studio code to add a key for Claude API: 482913 (valid 2 minutes)
   ```

   The label is the provider: Claude API, OpenAI API or Gemini API. The action is **add a key**
   or **remove a key**.
2. Type the six digits into the code dialog and select **Check code**. The code is valid for
   2 minutes. Cancel, or waiting past that, drops the key, and you type it again.
3. Studio checks the key with the provider before it is saved. A key the provider refuses,
   rate-limits or cannot check is not saved, and the saved key stays as it was.

Three wrong codes end the open code and print a warning in the terminal. Studio then waits 30
seconds, then 2 minutes, then 10 minutes before it accepts another code. At most ten codes are
issued in ten minutes, five seconds apart. A key set in an environment variable cannot be
changed in Studio, and the message says so. Removing a key asks for a confirmation and the code.

## Settings

**Settings** has three parts: your project name, **Appearance** (kept in this browser), and
**Technical**. Writes ask for confirmation. Read-only and offline states disable the fields.

Only the database browser, schema drift and migrations open on the computer alone. Studio shows
how to open them under **Technical → Database and previous Studio**: run `nativ studio --legacy`
in another terminal, press Ctrl K (Cmd K on a Mac), type Database and choose **Go to Database**.

Opening Settings keeps the search text. Returning to Tasks, Activity or Models shows it again.

Studio checks the foreground project every five seconds. The role and provider lists can be
cached for 30 seconds. A save checks the current assignment, model availability, project and
sign-in again. If the response is lost, Studio requests the latest state and never automatically
repeats the save. Core owns the final settings. Sensitive requests still require action on the
computer. The page exposes no shell or file operations. Its only task controls are claim, run and
stop for one task, and the plan controls above.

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

Studio runs on this computer only. It listens on `127.0.0.1`, and the sign-in lives in this
browser. Do not publish its port, and do not put it behind a tunnel or a shared address.

A session and the sign-in link last until Studio stops, and both live in host memory. A host
restart needs a new sign-in: run `nativ studio` again. Session cookies are HTTP-only and have no
expiry. Core's launch key, provider credentials, raw logs, commands and transcripts stay on the
computer.

The key code protects against a stolen browser session: someone who has only the page cannot
add or remove a key without the code from the terminal. It does not protect against a hostile
program. A program running under the same user account of this computer can reach what that
user can reach, including the code printed in the terminal. Run Studio only on a computer
you trust, and do not run unknown programs under the same account.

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

This flow prints the sign-in link. Use it only in the terminal on the computer. For other ports,
use `npm run host -- --core-port 4983 --port 4790` with the numbers changed to match.

## Verify a setup

Open the project with `nativ studio`. Compare the active milestone and agents with Core, then
stop the Core process and confirm that the page shows the saved timestamp and read-only controls.
Restart Core and confirm that the page returns to live data.
