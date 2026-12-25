# UI/UX Specifications

Plain language, concise. The Architect fills this in; workers follow it. Tasks point at a component with a specRef such as `ui_specs.md#appointment-list`.

---

## Planning Level
Pick one level and design track and write them here:
- **Level:** Quick | Standard | Full
- **Track:** Experience-First (Outside-In) | Data-First (Inside-Out)

- **Quick:** small fix, fast-path task, no design phase.
- **Standard:** new screen in an existing design. Flow + wireframe or component tree + component map. Reuse existing tokens.
- **Full:** new app, new platform or redesign. Discovery questions, brief, flows, two directions with style tiles, wireframes or component trees, component map. A redesign uses the mockup instead of the two directions with style tiles.

- **Experience-First (Outside-In):** UI flows and screen data needs drive API contracts and DB schema.
- **Data-First (Inside-Out):** Core database schema or pipeline models drive API contracts and UI views.

---

## Design Profile
The Architect picks one profile per project. Workers read the digest named here.
Native mobile and terminal UI projects leave the placeholder.
- **Profile:** taste-v1 | taste-v2
- **Digest:** .ai/design/taste/<v1|v2>/DIGEST.md
- **Design read:** Reading this as: <page kind> for <audience>, with a <vibe> language,
  leaning toward <design system or aesthetic>.
- **Dials:** DESIGN_VARIANCE <1-10> / MOTION_INTENSITY <1-10> / VISUAL_DENSITY <1-10>, and why
- **Design system:** <official package from taste-v2 section 2.A, or "none: Tailwind and tokens">
- **Stack notes:** React <major>, Next.js App Router yes/no, Tailwind <major>,
  motion package <motion | framer-motion | none>, icon library <name>
- **Redesign mode (taste-v2):** Greenfield | Preserve | Overhaul

---

## Design Brief
- **Who uses it:**
- **The job they are doing:**
- **Tone (three words):**
- **Things to avoid:**

---

## Users & Top Tasks
Top 3-5 user tasks and how often each happens.

| Task | Frequency |
| :--- | :--- |
| | |

---

## Real Content Samples
Real sample data per screen, drawn from `db_schema.json` and `api_contracts.json`. Include extremes: long names, empty values, big numbers. Never "Item 1" or lorem ipsum.

---

## User Flows
Each key journey step by step, with tap/click counts.

1. Journey name (N taps)
   1. Step
   2. Step

---

## Design Directions
Exactly two directions.

- **Direction A:**
- **Direction B:**
- **Chosen and why:**
- **Full level only:** style tile at `.ai/design/style-tile.html`
- **Redesign only:** no directions; approved mockup at `.ai/design/mockup.html`, approved on <date>. The mockup is the visual reference. This file records its rules: tokens, type roles, layout patterns and copy. Exact sizes for each component are not needed.

---

## Design Tokens
Placeholders the Architect fills, each with a one-line rationale. Do not copy a default palette.

```css
:root {
  /* Surface & canvas */
  --bg-canvas: <value>;        /* why */
  --surface: <value>;          /* why */
  --surface-hover: <value>;    /* why */
  --border-subtle: <value>;    /* why */
  --border-hover: <value>;     /* why */

  /* Typography & contrast */
  --text-primary: <value>;     /* why */
  --text-secondary: <value>;   /* why */
  --text-muted: <value>;       /* why */

  /* Brand & accents */
  --brand: <value>;            /* why */
  --brand-hover: <value>;      /* why */
  --brand-surface: <value>;    /* why */

  /* Status */
  --status-success: <value>;     --status-success-bg: <value>;
  --status-warning: <value>;     --status-warning-bg: <value>;
  --status-danger: <value>;      --status-danger-bg: <value>;
  --status-info: <value>;        --status-info-bg: <value>;

  /* Geometry & elevation */
  --radius-sm: <value>;  --radius-md: <value>;  --radius-lg: <value>;
  --shadow-sm: <value>;  --shadow-md: <value>;
}
```

**Flutter mapping:** each token maps to a `ThemeData` field (`colorScheme`, `textTheme`) or a `ThemeExtension` (status colors, radii, shadows). List the mapping here.

| Token | Flutter target |
| :--- | :--- |
| `--brand` | `colorScheme.primary` |
| `--status-*` | `ThemeExtension` |

---

## Platform Rules
- **Primary platform (designed first):**
- **Web:** sidebar or top bar, density, keyboard support, hover states, targets at least 32px, behavior on wide screens.
- **Mobile:** bottom nav and sheets, back gesture, one main action per screen, thumb reach, targets at least 48dp, offline / slow / permission-denied states, safe areas and keyboard.
- **Mobile design language (choose explicitly):** Material 3 | Cupertino | custom.

---

## Wireframes
Choose the format that best communicates the layout:
1. **ASCII Box Art:** Max 80 columns. Best for mobile screens, simple CRUD lists, and master-detail views.
2. **Semantic Component Tree:** Indented hierarchy with layout annotations (e.g. grid, split-view, v-stack, h-stack). Best for dense dashboards, data tables, and responsive multi-column web views.

Label each region `<ComponentName>`. One desktop wireframe per key screen, plus mobile for the primary screen. Use real content. HTML mockup by mode: a redesign (Redesign mode Preserve or Overhaul) has one approved, clickable mockup of the main screen at `.ai/design/mockup.html`. Its other screens, and all other work, use wireframes.

```
+--------------------------------------------------+
| <AppHeader>  Clinic Dela Cruz          [Sign out] |
+----------+---------------------------------------+
| <SideNav>| <AppointmentList>                      |
| Today    | 09:00  Maria Concepcion-Villanueva     |
| Patients | 09:30  (no name given)                 |
+----------+---------------------------------------+
```

Or Semantic Component Tree:
```yaml
Screen: AppointmentDashboard (Desktop 1280px+)
Layout: SplitView (sidebar: 240px, content: 1fr)
Tree:
- <AppSidebar (sticky, h-full)>:
    - <ClinicBrandHeader title="Clinic Dela Cruz">
    - <NavMenu active="today" items=["Today", "Patients"]>
- <MainContainer (v-stack, gap-6, p-6)>:
    - <AppointmentFilterBar (h-stack, justify-between)>
    - <AppointmentList (v-stack, gap-3)>:
        - Columns: [Time, PatientName, StatusBadge, ActionButtons]
```

---

## Component Map

| Region | Component | File path | States | Section |
| :--- | :--- | :--- | :--- | :--- |
| | | | | [appointment-list](#appointment-list) |

### appointment-list
Example component section. One per component: purpose, data, states, mutations, behavior. Keep the heading anchor stable.
- **Purpose:** Display upcoming patient appointments with instant check-in.
- **Data:** `Appointment[]` from `api_contracts.json#GET /appointments`.
- **States:** Loading skeleton (3 rows), Empty (prompt to book), Error (inline retry).
- **Mutations:**
  - *Check in:* Inline button spinner -> optimistic status badge change to Checked In.
  - *Cancel:* Confirm dialog -> optimistic remove. On error: rollback item with error toast.

---

## Copy & Wording
- **UI language(s):** e.g. English / Filipino
- **Key labels:**
- **Button verbs (domain words):**
- **Empty-state text:**
- **Error messages (plain language):**

---

## Signature Moments
One or two. Everything else stays restrained.

---

## States
Every component and view covers these.

| State | Requirement |
| :--- | :--- |
| **Loading** | Skeleton matching loaded dimensions. |
| **Empty** | Short explanation and a primary action. |
| **Error** | Plain diagnosis with a Retry action. |
| **Success** | Clear confirmation. |
| **Disabled** | Visibly inactive, with a reason where useful. |
| **Mutation / Action** | Behavior during Create/Update/Delete (optimistic vs inline spinner, disabled submit, rollback on failure). |
| **Mobile only** | Offline, slow connection, permission denied. |

---

## Accessibility
- **Focus rings:** `:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }`
- **Dialogs and drawers:** close with `Escape` and backdrop click; lock background scroll.
- **Labels:** `aria-label` on every icon-only button.
