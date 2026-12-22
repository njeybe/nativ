# nativ Studio · Supervisor first

**Phase 0 and the Phase 1 implementation are in Studio.** The [shared UI and Storybook](design-system.md)
support both the sample release and [live monitoring](live-monitoring.md). Owners can now
decide ordinary requests and control the plan from a paired device. Sensitive requests stay on
the host. To compare with the Core pages, see the [migration table](migration.md). The
Supervisor section below describes the intended full release.

## Phase 0 — Design system foundation

Build and test the shared UI in the existing Studio PWA using its demo data. Keep the
design system inside the Studio repository. Pairing, live data and owner approvals come
after this phase.

### Work in order

1. **Consolidate design tokens.** Define colors, typography, spacing, corner radii, glass
   effects and motion in one place. Keep dark mode as the default, use solid reading
   surfaces and reserve glass for navigation and controls. Keep both themes free of gradients.
2. **Extract recurring React components.** Start with cards, glass containers, list rows,
   buttons and icon buttons. Give form fields a shared way to associate labels, help text
   and errors with inputs, selects and switches. Reuse the existing status indicators,
   agent marks, activity log and inspector.
3. **Document behavior in Storybook.** Show each shared component and its relevant states,
   including hover, keyboard focus, disabled, read-only, loading, empty and error. Include
   dialogs, mobile sheets, notifications and loading placeholders. Keep Storybook out of
   the production PWA.
4. **Apply the components to the demo.** Start with Models and Settings, which repeat
   switches and form controls. Then migrate the other screens, keeping task and model
   rules in their features. Preserve the desktop sidebar, tablet layout and phone tab bar.

### Ready for Supervisor when

- [x] Models and Settings use the same field and switch components. Each control has an
      accessible name, and validation errors identify the field that needs attention.
- [x] Overview, Agents, Tasks, Activity and Models use shared components for recurring
      patterns. A shared spacing or style change reaches each screen without local copies.
- [x] Storybook covers the shared components. Keyboard and touch checks pass on the
      relevant layouts, including focus return after dismissing a dialog or sheet.
- [x] Phone, tablet and desktop reviews cover both themes, reduced motion and reduced
      transparency. Text stays legible and floating navigation leaves controls reachable.
- [x] `npm test` and `npm run test:e2e` pass, including offline reload, viewer restrictions
      and the distinction between current and future model assignments.

The Phase 0 review covered Chromium and WebKit at phone, tablet and desktop sizes.
The production bundle and offline cache exclude Storybook. A physical iPhone install
and native-device testing remain separate release checks.

## Phase 1 — Live monitoring

- [x] Pair a viewer or a Core-authorized owner with one project. List and revoke devices on the
      host. Support an existing private HTTPS connection to the Studio host.
- [x] Refresh milestones, task progress, active agents, subagents and activity on the five
      responsive screens. Distinguish recorded models from planned assignments.
- [x] Show **Since you last checked**, blocked reasons and **Needs you**. Separate retries
      and dependency waits from requests for human attention. Owners decide ordinary requests.
      Sensitive ones go to the host.
- [x] Let owners review inheritance and save allowed model and reasoning effort settings
      for future runs. Refuse stale edits and refresh after a lost response.
- [x] Keep the last project summary readable offline with a timestamp. Disable writes until
      Studio reconnects. Offer optional generic alerts for new owner requests.

### Release checks on real devices

- [ ] Pair the installed iPhone PWA over private HTTPS at home and away. Check suspension,
      offline recovery, revocation, permission prompts and actual Web Push delivery.
- [ ] Verify a model change against a disposable Core project with an active run. Confirm
      the next run picks up the assignment on Windows or macOS.

## Supervisor features

### What the owner can do

Open Studio on an iPhone at home or away through a private connection to the computer running
nativ. In one glance, see what changed, which agents are working, what each is doing, which model
it is using, and whether anything needs a decision. Use the larger screen for deeper investigation.

The owner can approve or reject ordinary exceptions and set models for future work from the
phone. Sensitive actions stay on the host computer. Core owns execution, permissions, project
state and verification. Studio presents the evidence and records the owner's intent through Core.

### What needs a decision

| Situation | Expected behavior |
| --- | --- |
| A check is retrying, a dependency is pending, or Core can resolve the issue itself | Show progress in Activity. No owner alert. |
| Core requests a choice within the approved scope, permissions and spending limits | Offer the owner a decision on a paired device. For example, approve a proposed change to the order of two independent tasks. |
| An owner selects a permitted model or effort for a role or subagent | Preview who inherits the setting and apply it to future runs after Core confirms the change. |
| A request changes credentials, access, spending limits, architecture, or could delete data | Explain the impact and mark it **Review on host**. A remote desktop browser has the same limits as a phone. |
| Core cannot establish permission, the proposal changed, or another device already answered | Show the current state and withhold the action until Core confirms what is still allowed. |

Only a request that needs human judgment counts toward **Needs you**. A blocked task can be
waiting on another task. A recommendation never counts as the owner's approval.

### The phone experience

1. **Overview** opens with changes since the last successful visit, active agents, release progress
   and a count of decisions that need the owner. When the count is zero, say so.
2. **Needs you** opens a focused list. Each item shows the project, affected task, reason for the
   pause, consequences, recommendation, alternatives and what can continue independently.
3. **Review** opens one decision at a time. Show the exact change before offering **Approve** or
   **Reject**. Leaving the screen keeps the decision pending. Swiping only navigates.
4. **Result** distinguishes a recorded decision from resumed work. Show whether the task is
   running, waiting or still blocked. Record the decision, actor, time and outcome in Activity.
5. **Models** shows the current run and next assignment separately. For example, a Backend run
   stays on GPT-5.2 while the next run uses Sonnet 4.5. An inherited Worker default and a custom
   subagent assignment must be distinguishable.

Preserve the five phone destinations — Overview, Agents, Tasks, Activity and Models. Reach
decisions directly from Overview or a notification. Keep the dark, gradient-free design, glass
navigation, solid reading surfaces and reduced-transparency option. On desktop, use the sidebar
and show details alongside the work.

### Connection, attention and recovery

- Pair the phone from the host. Let the owner revoke that device on the host. Keep the dashboard
  private and provider credentials on the computer.
- Offer an opt-in notification for each new owner decision. Keep project details off the lock
  screen. Opening the notification fetches the latest decision before presenting an action.
- If the computer is asleep or unreachable, show the last available summary and its timestamp,
  or a clear disconnected state if there is no saved summary. Disable approvals and model changes.
- After a lost response, check the recorded outcome before allowing another submission. Never
  replay an offline approval automatically. Viewer access remains read-only.

### Release boundary

The proposed first release follows one active project on one host. Defer the multi-machine
dashboard, remote shell, code editing, automatic approval based on past choices, and spending
controls. The existing React, Vite and TypeScript PWA stays separate from nativ Core.

Core currently reserves some decisions for an interactive terminal or a project-manager grant.
Phone approvals require an explicit owner-authorized path in Core. Studio must respect those
restrictions. A host handoff alone does not satisfy the ordinary phone approval requirement.

### Acceptance walkthrough

With the phone away from the home network, open a paired project and identify the active task,
agent and model. Watch a retry resolve without an alert. Review one ordinary exception and
confirm the decision appears once on both devices. Try an outdated copy of that request and
verify it cannot be applied again. Confirm a sensitive request only offers host review. Change
a future model while a task is running, then disconnect the host and verify Studio clearly marks
the last update and disables writes.
