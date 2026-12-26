# Studio design system

The Studio demo and Storybook import the same [styles](../src/styles/index.css) and
[React components](../src/components/ui/). The UI receives values and callbacks.
Feature components own inheritance, the recorded run model, future assignments and
the rules for read-only and offline access.

## Find a pattern

Run `npm run storybook` and open [the catalog](http://localhost:6006).
The toolbar controls theme and material independently. Resize the preview to check
phone, tablet and desktop layouts.

| Storybook group | Shared components | What to try |
| --- | --- | --- |
| Foundations | Card, GlassContainer, ListRow, Mark, Status | Switch to solid. Reading surfaces stay opaque in either mode. |
| Controls → Buttons | Button, IconButton, ChoiceGroup | Tab across the buttons. Compare hover, keyboard focus, disabled and loading states. |
| Controls → Tabs and tooltips | Tabs, Tooltip | Focus a tab for its description. Move left and right to switch panels. |
| Controls → Form fields | FormField, Input, Select, Switch | Toggle inheritance by tapping its label. Correct the two validation errors separately. |
| Feedback | Notice, EmptyState, Skeleton | Dismiss a confirmation. Compare an offline message with an error and a loading placeholder. |
| Overlays | Dialog, Sheet | Press Escape or swipe right in the sheet. Check where focus returns. |
| Studio | Navigation, ActivityLog, Inspector | Open an event and inspect its model in read-only mode. Try the phone dock at 390 px. |

## Overview prototype

The demo adapts [shadcn/ui Tabs](https://ui.shadcn.com/docs/components/radix/tabs) and
[Tooltip](https://ui.shadcn.com/docs/components/radix/tooltip) in [the shared UI kit](../src/components/ui/shadcn/).
They use the individual Radix packages and [Studio tokens](../src/styles/shadcn.css).
The [upstream license](../src/components/ui/shadcn/LICENSE.md) accompanies the components.

The demo replays a visit at 09:25 and a snapshot at 09:42. The agent tracks share a ten-minute
window. Focus an agent or open its task for the event times.
A failed check can block work without creating an owner decision.

On desktop and tablet, choose **Recent activity** or **Up next**. On phones, tap **Activity**
in the dock or **Queued** under the release. Each group of ticks in the release chart and each
segment of the phone strip represents one task. The four status counts open filtered task lists.

## Agents prototype

The [Agents demo](../design/agents.html) opens on a shared timeline. Select 10, 15 or 30 minutes
to compare runs. Solid bars show work, striped bars show checks, and diamonds mark individual
failures in that window. Open a row for the full task history and the recorded and future models.

**Directory** lists agents and subagents. Search a task by title or number to open it directly,
including work queued for a role that already has a running task. Select an idle role to inspect
its model settings. Changes in this demo apply to future runs on this device only.

[Mark](../src/components/Mark.tsx) maps all 16 roles to Lucide React icons. Apply each role’s
neutral gray to the strokes and leave the background transparent.
[AgentIdentity](../src/components/AgentIdentity.tsx) keeps the same role, model and task labels
on the Overview and Agents screens.

## Tasks prototype

The [Tasks demo](../design/tasks.html) puts blocked work first, followed by running and queued
tasks. Expand completed work at the bottom or find it directly by ID, title, agent or model.
Press **/** to focus the search when no text field has focus. **Ctrl K** or **⌘ K** opens
**Find a page** from any page. On a phone, tap the magnifying glass in the header.

**Dependencies** links queued tasks to the work or checks they need. Search for a prerequisite
to see its waiting tasks, or search for a waiting task to see its prerequisite. The list keeps
its status filter when you switch views. Open any task for details. The model shown for queued
work is the planned assignment, while earlier runs keep their recorded models.

This design uses the sample release only. The live screens use the same layouts. See
[live states](live-states.md).

## Activity prototype

The [Activity demo](../design/activity.html) starts with events since the previous visit. Open
an event to inspect its task and recorded model. **Failures** isolates failed checks. Search
by time, agent, task number, title, model or event text, including earlier events.

On larger screens, select a five-minute interval in **Last 30 minutes** or a row under
**By agent** to narrow the feed. Each colored segment represents one event. Phones use an
agent selector above the feed. Clearing filters brings back the full history.

## Models prototype

The [Models demo](../design/models.html) separates custom assignments from subagents using
the Worker default. Open **Edit default** to see which subagents will inherit a change.
Open a role and turn off **Use Worker default** to set its own model and effort. Turn the
switch back on and save to restore inheritance.

Select a provider to filter the current list. Search covers both agents and subagents.
The effort bars correspond to Low, Medium, High and Max. Model choices apply to future
runs on this device. Running and finished tasks retain their recorded models. Read-only and
offline sessions can inspect assignments.

These prototypes use demo data. The live screens use the same layouts with live data. See
[live states](live-states.md).

## Settings prototype

Open [Settings](../design/settings.html) from the gear in the sidebar or phone header.
**Done**, **Esc** and a right swipe on a phone return to the previous view with its filters
and search intact. **Ctrl ,** or **⌘ ,** toggles Settings. The phone dock keeps its five destinations.

Both themes use flat, neutral grays for surfaces, text, icons, actions, focus and selection.
Dark uses a `#101010` canvas and `#1a1a1a` panels. Light uses a `#f5f5f5` canvas and white panels.
Reserve `--teal`, `--coral` and `--gold` for status indicators only.

**Dark** is the default. **System** follows the device theme. The demo saves appearance in
this browser when storage is available. **Reset** only affects appearance. The device’s
motion preference takes priority over animation. **Demo state** changes the sample release
for this visit. The quick controls in the status menu share the same values.

## Live inspector and Settings

The live Studio opens the [Inspector](../src/components/Inspector.tsx) for a task, an agent run,
a model or **Needs you**. It is a side panel on a wide window and a full-screen sheet on a narrow one.
A task or run shows six tabs built on the shared Tabs: Overview, Transcript, Changes, Checks,
Evidence and Decisions. The route keeps the open panels and tab in the URL hash, and Escape
returns to the parent.

The live [Settings page](../src/live/LiveSettings.tsx) is the sixth destination, not a dock
item. It shows the project name, the **Appearance** card and one row, **Technical**. It
reuses the shared Switch, Select and Dialog, and the same appearance card as the demo.
Writes ask for confirmation. Read-only and offline states disable the fields.

## Business pages

The live pages speak to a business owner first. [The business guide](studio-business.md) sets
the wording and layout, and the approved prototype is [studio-business.html](../design/studio-business.html).

- **Overview** is a weekly report: **Needs you**, **Finished**, **In progress**, **At risk**
  and **Cost** rows, then **Latest activity**. **Weekly report** opens the report.
- **Needs you** lists questions, one decision card each. See the next section.
- **Agents**, **Tasks** and **Models** use plain names for jobs and work. Technical identifiers
  stay in a closed disclosure.
- **Activity** has three tabs: **Updates**, **Past decisions** and **Reports**. Past decisions
  offers undo where Core allows it. Reports has **Copy report**.
- **Settings** is the gear. It shows the project name, **Appearance** and one **Technical** row.

Use the neutral gray tokens. Reserve the three status colors, teal, coral and gold, for
outcomes, problems and attention, and always pair them with words. Studio never invents a cause,
an effect or a date: a missing value is shown as missing.

## Decision card

[DecisionCard](../src/live/decisions/DecisionCard.tsx) follows one short question. It shows
**If you say yes** and **If you say no**, the risk word with its reason and reversibility, and
the advice. It has one closed **Technical details** disclosure
([TechnicalDetails](../src/live/decisions/TechnicalDetails.tsx)).

Both buttons name their action. The recommended choice gets the primary style, and neither
button is focused automatically. Choosing one opens a confirmation that starts on **Cancel**.
A request with no explanation says so and offers **Ask for a simpler explanation**, which
approves and rejects nothing. A request that changed shows its current explanation again.

## Technical area

**Settings → Technical** is one closed area with a list of tools. It opens on the list, and
**Close tools** returns to Overview. Each tool keeps its own row: worktrees, code changes and
file risk, usage, benchmarks, transcripts and raw logs, the agent run timeline, providers and
keys, triage, project limits, database and previous Studio, and add task. The area adds no
sixth page and keeps the other pages unchanged.

Its markup uses the shared Card, ListRow and Notice components. Keys are entered in a password
field that is cleared at once. The 6-digit code for a key change is typed in a dialog that is
dropped after two minutes. See [live monitoring](live-monitoring.md#provider-keys).

## Reuse a control

[DashboardSearch](../src/components/ui/DashboardSearch.tsx) provides the header search field
for Tasks, Activity and Models. [FilterSelect](../src/components/ui/FilterSelect.tsx) uses the
native picker for status, agent and provider filters.

`Input`, `Select` and `Switch` share the label, help and error handling in
[FormField](../src/components/ui/FormField.tsx). Pass the label even when the visual design
calls for `layout="hiddenLabel"`. Each instance gets a unique ID unless a shortcut needs
a specific target. Help and error IDs are linked through `aria-describedby`.
An error also sets `aria-invalid` and is announced as an alert.

```tsx
<Switch
  label="Use Worker default"
  help={worker.model + ' · ' + worker.effort + ' effort'}
  checked={inherit}
  disabled={locked}
  onChange={setInherit}
/>
```

Use `readOnly` for copyable text. Disable the switch, select and effort group when changes
are unavailable. A failed storage write is a form-level error. Studio keeps the draft open
and preserves the last saved assignment.

Buttons default to `type="button"`. Set `type="submit"` explicitly for the save action.
Give every icon button a label. Use a clickable card only when the entire card performs
one action. Use a plain card for groups that contain interactive rows.

## Visual rules

- [Tokens](../src/styles/tokens.css) define the color palette, type scale, spacing, radii,
  glass effects and motion. Change `--pad` to adjust card padding across all five screens.
- Dark is the default. Both themes use flat colors. Reserve glass for navigation and
  controls. The inspector, cards and preferences dialog use solid reading surfaces.
- Reduced transparency and increased contrast select solid controls. The in-app switch
  also works on browsers without a transparency preference. Reduced motion stops
  transitions, entrance animations and loading animations.
- The sidebar becomes a rail at 1000 px and a bottom dock at 680 px. On phones the
  inspector fills the screen. The last control can scroll above the dock and safe area.
- Mount a dialog or sheet when opened and unmount it on dismissal. Use a label or
  a heading ID. Native modal behavior keeps focus inside, and dismissal restores the opener.

## Verification

`npm test` checks model and task rules. `npm run test:e2e` builds the production app and
checks offline reload, read-only restrictions, model changes, storage failure, keyboard and
touch flows, contrast, motion, layout and accessibility. It also checks the output and
offline cache for Storybook assets.

`npm run test:storybook` builds the catalog separately, renders every story and checks
field associations, hover, keyboard focus, overlays, materials and notifications.
Storybook uses explicit controls for TypeScript 7 and a separate Vite configuration. Loading placeholders are available
in the catalog without adding a delay to the local demo.

For a second browser engine, install Playwright WebKit and run
`npx playwright test --browser=webkit` after building the app. Browser emulation covers
the layouts and interactions. For sign-off on hardware, check the safe areas, keyboard and glass effect on each target
browser.
