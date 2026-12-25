# Live monitoring in nativ Studio

Studio follows one project on one computer. It uses the local nativ pipeline API. The phone
talks only to the Studio host. Keep the computer awake and the terminal open while using it.

## Start on the computer

Use a nativ installation that includes Studio. From the project directory you want to follow,
run one command in one terminal.

```sh
nativ studio
```

The browser opens and signs you in as owner. The sign-in is a single-use link that lasts five
minutes. If you start `nativ studio` without an interactive terminal, it prints a viewer link
instead, because owner access needs a person at the terminal.

The default address is [127.0.0.1:4790](http://127.0.0.1:4790). Use `-p` for another port, and
`--no-open` to keep the browser closed. Two projects can be open at once. The second one takes
the next free port. With `--origin`, the port is fixed: if it is busy, Studio stops and names the
port, so your private address never reaches another Studio. If that port is busy, Studio says
so and names it. Close the other Studio, or start this one with another `-p` and point the
private address there. Press Ctrl+C in the terminal to stop.

If the Studio files are missing from the install, `nativ studio` says so and opens the previous
Studio. To open the previous Studio yourself, run `nativ studio --legacy`.

## Pair a device

Connect a phone from the website on the computer. Open **Settings**, then **Devices**, and choose
**Connect a phone**.

1. If there is no private address yet, enter one first, as in
   [Reach the computer from an iPhone](#reach-the-computer-from-an-iphone).
2. Choose **Viewer** or **Owner** access, then **Show code**.
3. On the phone, scan the QR code, or enter the eight-digit code in the Studio app. The QR code
   appears only while the private address is active.

**Connected devices** lists each phone with its access and expiry. Remove a phone there; it is
signed out and must pair again. **Private address** shows the saved address. Changing or turning
off the address signs out connected phones.

Only the owner browser on the computer manages devices. A phone or a viewer sees a note that
devices are managed on the computer.

## Pair from the terminal

When the website is not open, enter these commands at the `studio>` prompt on your computer.

| Command | Effect |
| --- | --- |
| `pair` | Create a viewer code. Viewers can read the project and inspect model assignments. |
| `owner` | Create an owner code. Owners can also decide requests, control the plan and tasks, change future models and opt into decision alerts. |
| `open` | Print a new sign-in link for this computer. It works once and lasts five minutes. |
| `list` | Show device IDs, access levels and expiration times. The same ID appears in Studio preferences. |
| `revoke <id>` | End that device's session and stop its alerts. |
| `revoke all` | End all sessions and cancel any unused code. |
| `quit` | Shut down the host and clear pairing state. |

When `nativ studio` started the host, `owner` does not ask for the launch link. Without an
interactive terminal there is no owner access. Only enter the eight-digit pairing code in the PWA. A code is single use, expires
after two minutes or five failed guesses, and replaces any earlier unused code.

Sessions last up to 12 hours and live in host memory. A host restart requires pairing again.
If Core restarts, pair again as owner to restore model changes. **Unpair device** under **This browser** in
Settings ends the session and clears that browser's saved project while connected.

## Reach the computer from an iPhone

Use Tailscale, a private network that links your own devices. `tailscale serve` shares Studio
only with devices on your tailnet. Never use `tailscale funnel`. It publishes Studio to the
internet.

1. Turn on Tailscale on the computer and on the iPhone.
2. On the computer, share Studio's port over your tailnet. Use the port that `nativ studio`
   shows, 4790 by default. The names below are examples. Use your own computer and tailnet names.

   ```sh
   sudo tailscale serve --bg 4790
   ```

3. On the computer, open **Settings**, then **Devices**. In **Private address**, enter
   `https://<computer>.<tailnet>.ts.net` and save. The address is saved for this project.
4. Choose **Connect a phone**, pick the access, and choose **Show code**. On the iPhone, scan the
   QR code, or open the address in Safari and enter the eight-digit code.

The computer keeps its own owner sign-in at `127.0.0.1`, so the computer stays signed in while
the phone uses the private address.

You can also start with `nativ studio --origin https://<computer>.<tailnet>.ts.net`. That sets the
address for this run only and does not change the address saved for the project. Sign-in on the
computer still works.

To stop sharing Studio with your phone, turn off the address in **Devices**, then run this on the
computer:

```sh
sudo tailscale serve --https=443 off
```

If the phone shows **Request origin refused**, phone access is off for this Studio, usually because
the saved address points to another port. In **Devices**, **Phone access is off** names that port.
Run the `tailscale serve` command it shows, then choose **Use on this port**.

Studio does not set up networking, certificates or a tunnel. The `tailscale serve` command does
that part. Other private setups work the same way: a trusted HTTPS reverse proxy that forwards
to `http://127.0.0.1:4790` and keeps the original `Host` header. Keep the native Core port on
loopback. Never publish either port to the internet.

On iPhone, open the address in Safari, add it to the Home Screen as a web app, then launch and
pair **inside the installed app**. Allow one online load for offline startup.

## Read the dashboard

- **Overview** has a check-in line, **Needs you**, **Active agents**, the milestone ring,
  **Recent activity** and **Up next**, and a blocked card.
  - The check-in line counts changes since your last visit on this device. On a first visit it
    says **First check-in on this device**. Tap it to open **Activity**.
  - **Needs you** shows how many requests wait for you. Tap it to open them.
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
  the `nativ task add` command for the host.
  - **Worktrees** lists the project's worktrees. Only an owner can open it. A row opens the
    task's transcript while it runs, or its changes after it finishes.
- **Activity** has **All** and **Failures** tabs. A **Last 30 minutes** chart and a **By agent**
  list narrow the feed. Tap a chart bar or an agent to filter.
  - It shows up to 100 recognized events from the latest 300 Core events. The agent view uses
    Core's 60-minute activity window.
  - A criterion decision shows its pass or fail and **Decided by** the actor. A decision made
    from the CLI shows **Actor unknown**.
- **Inspector** opens beside the page on desktop and fills the screen on a phone. Open a task,
  an agent run, a model or **Needs you**. A task or run has six tabs: **Overview**,
  **Transcript**, **Changes**, **Checks**, **Evidence** and **Decisions**. The link keeps the
  tab, so a reload or a pasted link opens the same view. Escape or Back returns to the page.
- **Evidence review** in task details needs a connected owner. A viewer, or an owner who is
  offline, sees why instead of the decision controls ("Viewer access. Only an owner can review
  evidence." or "Reconnect to review evidence."). On reconnect Studio loads current evidence
  again before you can decide. A stale manual criterion offers **Pass** and **Fail** with a
  note. A stale automated check asks for a rerun instead.
- **Models** shows the **Worker default** card and the roles in three groups: **Agents**,
  **Custom** and **From Worker**. Select a role to open its editor, then use **Save for future
  runs**. A change applies to future runs only. Core routes documenter tasks to Documenter and
  other project tasks to Worker.
  - **By provider** counts how many roles are assigned to each provider. It does not show
    whether a provider is connected.
  - When no provider is connected, Models says **No provider connected.** and asks you to
    connect one on the host.
  - When no model can be chosen, Models says **No models available.** and asks you to check
    providers on the host.
  - When the provider list fails to load, Models says **Couldn't load providers.** Assignments
    stay visible, model changes are paused, and **Refresh** reloads the snapshot.

## Decide and control as an owner

Only a connected owner sees these controls. A viewer or an offline owner sees why they are off.

- **Needs you** lists open requests: review escalations, plan changes and lessons. **Approve**
  or **Reject** shows a confirmation first. Leaving keeps the request pending. Low-risk lessons
  and plan changes can be approved together, with a short undo window.
- Each request carries a version stamp. If the request changed after you opened it, the host
  and Core refuse the decision with "This request changed. Review it again." Reopen it and
  decide again. This includes escalations, whose stamp is a hash of the escalation.
- Access, credential and other sensitive requests show **Review on host** and cannot be decided
  remotely.
- **Plan controls** sit beside the page title on wide screens. They show **Run plan**, **Pause
  plan** or **Resume plan**, and a menu for **Stop plan** and **Stop chat agents**. On narrower
  screens one status button opens that menu, as a sheet on a phone. Plan controls are not shown
  on Settings. **Stop chat agents** asks all chat agents to stop and leaves the plan running.
  Both stops ask for confirmation.
- **Task controls** in a task's inspector offer **Claim task**, **Run task** and **Stop task**
  for that one task. Claim and run need a queued task with no unfinished dependencies. Stop
  needs a running task.
- If a reply is lost, Studio says so and refreshes. Check the latest activity before you try
  again. Studio never repeats a control on its own.

## Settings

**Settings** is the sixth destination, from the gear. It starts with **Devices**, which only the
owner browser on the computer manages: connect a phone, see connected devices, remove a phone and
save the private address. Then it has three groups.

- **This browser** holds appearance, **Decision alerts** and **Unpair device** for this device.
- **Project** holds **Project settings** and **Home layout**. Project settings are numbers
  such as parallel tasks, check timeouts and activity retention. Each has a range that Core
  also enforces. Saving asks you to confirm, because changes apply to everyone. Home layout
  chooses the tiles and density of the Core home page. Viewers and offline owners read only.
- **Host tools** lists what opens only on the computer. That is database browsing, record
  edits, provider credentials and sensitive decisions. It shows how to open the database: run
  `nativ studio --legacy` in another terminal, press Ctrl K (Cmd K on a Mac), type Database and
  choose **Go to Database**.

Opening Settings keeps the search text. Returning to Tasks, Activity or Models shows it again.

For the Core pages these screens replace, see [the migration table](migration.md).

Studio checks the foreground project every five seconds. The role and provider lists can be
cached for 30 seconds. A save checks the current assignment, model availability, project and
owner access again. If the response is lost, Studio requests the latest state and never
automatically repeats the save. Core owns the final settings. Sensitive requests still
require action on the host. The bridge exposes no shell or file operations. Its only task
controls are claim, run and stop for one task, and the plan controls above.

## When data is missing

The banner at the top of the page says what failed. Saved data stays readable, and changes are
paused until the connection is back. Tap **Try again** after you fix the cause.

| What you see | Why | What to do |
| --- | --- | --- |
| **Can't reach the Studio host.** | The phone cannot reach the host. | Turn on Tailscale or your private connection. Check that the computer is awake and `nativ studio` is running. |
| **Studio can't reach nativ Core.** | The host runs but Core does not answer. | On the computer, look at the terminal where `nativ studio` runs. If it shows an error or stopped answering, press Ctrl+C and run `nativ studio` again, with the same `--origin` if you use one. Paired devices must pair again after a restart. |
| **Core changed while Studio was open.** | Core was replaced by a version that this Studio cannot use. | On the computer, restart `nativ studio` with the version of nativ that runs Core. |
| **Studio has been updated.** | This browser is using an older copy of Studio. | Tap **Reload Studio**. The browser loads the version on the host. |
| **Couldn't load the project.** | The host sent data Studio cannot read. | Tap **Try again**. If it repeats, check the host terminal for errors. |

With no saved project on this device, the same messages appear on a pairing card. Studio shows no
sample project in their place.

## Optional decision alerts

Alerts need the optional `web-push` package. Install it once with `npm install -g web-push`.
Then give a real Web Push contact address, in addition to your private origin.

```sh
nativ studio --origin https://studio.example.internal --contact mailto:owner@example.com
```

Pair as owner, open **Live → Studio preferences** and enable **Decision alerts**. The browser
must support push and grant permission. While subscribed, the running host checks for new
owner requests every 15 seconds. Existing requests are skipped. The browser's push service
receives a generic encrypted message. The lock screen shows only that a decision needs
attention. Tapping it asks Studio for the latest requests. A resolved request stays closed.

Delivery is best effort. The host keeps push keys and subscriptions in memory. After a host
restart pair again and re-enable alerts. To stop delivery, turn off the switch or revoke the
device. Without a contact the host runs without push.

## Offline data and trust

Pair only trusted devices. The service worker stores the application files. It never caches API
responses. Studio saves the latest limited project snapshot in browser local storage for
offline reading. It includes project and milestone names, task titles, blocked notes, recent
activity, model settings and request summaries. Treat these as private project information.
Core's launch key, provider credentials, raw logs, commands and transcripts are excluded.
Session cookies are HTTP-only. Offline controls cannot submit changes.

Revocation immediately blocks further host access. A disconnected device may still show its
local copy. Studio discards it on a rejected reconnect or when it detects expiry. To erase
the copy on a disconnected device, clear site data there.

## For Studio developers

This flow runs the host from source, in the `studio/` folder of the nativ repository. It needs
Node.js 22.18 or later, and Core in a second terminal, started from the project you want to
follow.

```sh
nativ studio --legacy --no-open
```

Leave the private launch link in that terminal. In `studio/`, install once and rebuild after
source changes.

```sh
npm ci
npm run build
npm run host
```

This flow does ask for the launch link for `owner`. Paste it **only into the hidden prompt on
the computer**, and keep it off the phone, command line and chat. For other ports, use
`npm run host -- --core-port 4983 --port 4790` with the numbers changed to match.

## Verify a setup

Connect a viewer phone first, from **Settings**, **Devices**. Compare the active milestone and
agents with Core, then take the device offline and confirm the saved timestamp and read-only
controls. Reconnect, then remove the phone in **Settings**, **Devices**. Studio should return to
pairing. For phone release testing, repeat
over the private connection away from home and verify a new request on the installed app.
Use an isolated project for real owner writes and device notification delivery checks.
