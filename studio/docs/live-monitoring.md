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
port, so your private address never reaches another Studio. Press Ctrl+C in the terminal to stop.

If the Studio files are missing from the install, `nativ studio` says so and opens the previous
Studio. To open the previous Studio yourself, run `nativ studio --legacy`.

## Pair a device

Enter a command at the `studio>` prompt on your computer.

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
If Core restarts, pair again as owner to restore model changes. **Unpair device** in preferences
ends the session and clears that browser's saved project while connected.

## Reach the computer from an iPhone

Use an existing private connection, such as a private VPN. Configure a trusted HTTPS reverse
proxy on the computer to serve a dedicated private hostname at the root path. Forward requests
to `http://127.0.0.1:4790` and preserve the original `Host` header. Restrict the endpoint to
your devices. Keep the native Core port on loopback. Never publish either port to the internet.

Replace the example hostname with your exact HTTPS origin, without a path or trailing slash.

```sh
nativ studio --origin https://studio.example.internal
```

With `--origin` the automatic sign-in is off, so pair with `owner` or `pair`. The host still listens on loopback and now accepts requests addressed to that private origin.
Use the same HTTPS address on the computer. Studio does not set up networking, certificates or
a tunnel. On iPhone, open the address in Safari, add it to the Home Screen as a web app, then
launch and pair **inside the installed app**. Allow one online load for offline startup.

## Read the dashboard

- **Overview** shows milestone progress, active agents, blocked work and **Needs you**.
  **Since you last checked** compares the current state with the last snapshot saved before
  opening or returning to Studio. It summarizes changes visible in those snapshots.
- **Overview** links go to **Tasks**. **Blocked tasks** opens all milestones filtered to
  Blocked, so a blocker outside the active milestone is reachable. **Up next** opens the
  active milestone filtered to Queued.
- **Agents** shows the role, task, model and effort reported by Core. It also lists finished
  runs with their result: Completed, Aborted or Stopped. A finished run is not counted as
  active. Missing data shows **Not reported**, and a run with no recorded role shows
  **Role not reported**. **Tasks** filters by milestone and status and searches IDs, roles and
  models. A queued task can show its planned model. Running work keeps its recorded model.
  **Tasks** has three tabs: **Board**, **Flow** and **Worktrees**. A worktree row opens the
  task's transcript while it runs, or its changes afterward.
- **Inspector** opens beside the page on desktop and fills the screen on a phone. Open a task,
  an agent run, a model or **Needs you**. A task or run has six tabs: **Overview**,
  **Transcript**, **Changes**, **Checks**, **Evidence** and **Decisions**. The link keeps the
  tab, so a reload or a pasted link opens the same view. Escape or Back returns to the page.
- **Evidence review** in task details needs a connected owner. A viewer, or an owner who is
  offline, sees why instead of the decision controls ("Viewer access. Only an owner can
  review evidence." or "Reconnect to review evidence."). On reconnect Studio loads current
  evidence again before you can decide. A stale manual criterion offers **Pass** and **Fail**
  with a note. A stale automated check asks for a rerun instead.
- **Activity** shows up to 100 recognized events from the latest 300 Core events. The agent
  view uses Core's 60-minute activity window. Criterion decisions appear with the recorded
  pass or fail and **Decided by** the actor. A decision made from a CLI lane records no actor
  and shows **Actor unknown**. A retry or dependency wait alone never prompts
  the owner. Provider access issues and outstanding human decisions point to **Review on host**.
- **Models** lists Core roles and specialties that inherit Worker. Select a role, review
  affected work, choose a connected provider's unlocked model and supported reasoning effort,
  then use **Save for future runs**. Core currently routes documenter tasks to Documenter and
  other project tasks to Worker. Independent per-specialty overrides require support in Core.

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
- **Plan controls** appear above every page except Settings. Run, pause, resume and stop the
  plan. **Stop chat agents** asks all chat agents to stop and leaves the plan running. Both
  stops ask for confirmation.
- **Task controls** in a task's inspector offer **Claim task**, **Run task** and **Stop task**
  for that one task. Claim and run need a queued task with no unfinished dependencies. Stop
  needs a running task.
- If a reply is lost, Studio says so and refreshes. Check the latest activity before you try
  again. Studio never repeats a control on its own.

## Settings

**Settings** is the sixth destination, from the gear. It has three groups.

- **This browser** holds appearance and **Decision alerts** for this device.
- **Project** holds **Project settings** and **Home layout**. Project settings are numbers
  such as parallel tasks, check timeouts and activity retention. Each has a range that Core
  also enforces. Saving asks you to confirm, because changes apply to everyone. Home layout
  chooses the tiles and density of the Core home page. Viewers and offline owners read only.
- **Host tools** lists what opens only on the computer. That is database browsing, record
  edits, provider credentials, sensitive decisions and device pairing. It shows how to open
  the database: run `nativ studio --legacy` in another terminal, press Ctrl K (Cmd K on a Mac),
  type Database and choose **Go to Database**. For devices, use `pair`, `owner`, `list` and
  `revoke <id>` at the `studio>` prompt.

For the Core pages these screens replace, see [the migration table](migration.md).

Studio checks the foreground project every five seconds. The role and provider lists can be
cached for 30 seconds. A save checks the current assignment, model availability, project and
owner access again. If the response is lost, Studio requests the latest state and never
automatically repeats the save. Core owns the final settings. Sensitive requests still
require action on the host. The bridge exposes no shell or file operations. Its only task
controls are claim, run and stop for one task, and the plan controls above.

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

Pair a viewer first. Compare the active milestone and agents with Core, then take the device
offline and confirm the saved timestamp and read-only controls. Reconnect and revoke the
device from the host. Studio should return to pairing. For phone release testing, repeat
over the private connection away from home and verify a new request on the installed app.
Use an isolated project for real owner writes and device notification delivery checks.
