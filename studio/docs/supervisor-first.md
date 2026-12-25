# nativ Studio · Supervisor first

**Phase 0 and the Phase 1 implementation are in Studio.** The [shared UI and Storybook](design-system.md)
support both the sample release and [live monitoring](live-monitoring.md). Studio in 3.9.0 is a
website on this computer, at `127.0.0.1`. Owners can decide ordinary requests and control the plan
from it. Sensitive requests stay on the computer. To compare with the Core pages, see the
[migration table](migration.md). The Supervisor section below describes the intended full release.

## Phase 0 — Design system foundation

Build and test the shared UI in the Studio app using its demo data. Keep the design system
inside the Studio repository. Live data and owner approvals come after this phase.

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
   dialogs, sheets, notifications and loading placeholders. Keep Storybook out of the
   production build.
4. **Apply the components to the demo.** Start with Models and Settings, which repeat
   switches and form controls. Then migrate the other screens, keeping task and model
   rules in their features. Preserve the desktop sidebar, tablet layout and narrow-screen tab bar.

### Ready for Supervisor when

- [x] Models and Settings use the same field and switch components. Each control has an
      accessible name, and validation errors identify the field that needs attention.
- [x] Overview, Agents, Tasks, Activity and Models use shared components for recurring
      patterns. A shared spacing or style change reaches each screen without local copies.
- [x] Storybook covers the shared components. Keyboard and touch checks pass on the
      relevant layouts, including focus return after dismissing a dialog or sheet.
- [x] Narrow, tablet and wide reviews cover both themes, reduced motion and reduced
      transparency. Text stays legible and floating navigation leaves controls reachable.
- [x] `npm test` and `npm run test:e2e` pass, including offline reload, read-only restrictions
      and the distinction between current and future model assignments.

The Phase 0 review covered Chromium and WebKit at narrow, tablet and wide sizes.
The production bundle excludes Storybook.

## Phase 1 — Live monitoring

- [x] Show one project to the owner browser on this computer, signed in with a single-use link
      that `nativ studio` opens.
- [x] Refresh milestones, task progress, active agents, subagents and activity on the five
      responsive screens. Distinguish recorded models from planned assignments.
- [x] Show **Since you last checked**, blocked reasons and **Needs you**. Separate retries
      and dependency waits from requests for human attention. Owners decide ordinary requests.
      Sensitive ones go to the host.
- [x] Let owners review inheritance and save allowed model and reasoning effort settings
      for future runs. Refuse stale edits and refresh after a lost response.
- [x] Keep the last project summary readable while Studio cannot reach Core, with a timestamp.
      Disable writes until Studio reconnects.

### Release checks

- [ ] Verify a model change against a disposable Core project with an active run. Confirm
      the next run picks up the assignment on Windows or macOS.

## Supervisor features

### What the owner can do

Open Studio on this computer with `nativ studio`. In one glance, see what changed, which agents
are working, what each is doing, which model it is using, and whether anything needs a decision.

The owner can approve or reject ordinary exceptions and set models for future work from Studio.
Sensitive actions stay on the host computer. Core owns execution, permissions, project
state and verification. Studio presents the evidence and records the owner's intent through Core.

### What needs a decision

| Situation | Expected behavior |
| --- | --- |
| A check is retrying, a dependency is pending, or Core can resolve the issue itself | Show progress in Activity. No owner alert. |
| Core requests a choice within the approved scope, permissions and spending limits | Offer the owner a decision in Studio. For example, approve a proposed change to the order of two independent tasks. |
| An owner selects a permitted model or effort for a role or subagent | Preview who inherits the setting and apply it to future runs after Core confirms the change. |
| A request changes credentials, access, spending limits, architecture, or could delete data | Explain the impact and mark it **Review on host**. |
| Core cannot establish permission, the proposal changed, or another decision already answered | Show the current state and withhold the action until Core confirms what is still allowed. |

Only a request that needs human judgment counts toward **Needs you**. A blocked task can be
waiting on another task. A recommendation never counts as the owner's approval.

### Overview, decisions and models

1. **Overview** opens with changes since the last successful visit, active agents, release progress
   and a count of decisions that need the owner. When the count is zero, say so.
2. **Needs you** opens a focused list. Each item shows the project, affected task, reason for the
   pause, consequences, recommendation, alternatives and what can continue independently.
3. **Review** opens one decision at a time. Show the exact change before offering **Approve** or
   **Reject**. Leaving the screen keeps the decision pending.
4. **Result** distinguishes a recorded decision from resumed work. Show whether the task is
   running, waiting or still blocked. Record the decision, actor, time and outcome in Activity.
5. **Models** shows the current run and next assignment separately. For example, a Backend run
   stays on GPT-5.2 while the next run uses Sonnet 4.5. An inherited Worker default and a custom
   subagent assignment must be distinguishable.

Keep the dark, gradient-free design, glass navigation, solid reading surfaces and
reduced-transparency option. Use the sidebar and show details alongside the work.

### Connection and recovery

- Keep the dashboard on this computer and provider credentials on the computer.
- If Core is unreachable, show the last available summary and its timestamp, or a clear
  disconnected state if there is no saved summary. Disable approvals and model changes.
- After a lost response, check the recorded outcome before allowing another submission. Never
  replay an unsent decision automatically. Viewer access remains read-only.

### Release boundary

The first release follows one active project on one computer. Defer the multi-machine
dashboard, remote access, remote shell, code editing, automatic approval based on past choices,
and spending controls. Studio stays separate from nativ Core.

Core currently reserves some decisions for an interactive terminal or a project-manager grant.
Approvals from Studio require an explicit owner-authorized path in Core. Studio must respect those
restrictions. A host handoff alone does not satisfy the ordinary approval requirement.

### Acceptance walkthrough

Open a project with `nativ studio`, then identify the active task, agent and model. Watch a retry
resolve without an alert. Review one ordinary exception and confirm the decision appears once.
Try an outdated copy of that request and verify it cannot be applied again. Confirm a sensitive
request only offers host review. Change a future model while a task is running, then stop Core and
verify Studio clearly marks the last update and disables writes.
