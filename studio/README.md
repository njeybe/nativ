# nativ Studio

A website that follows one nativ project on the computer that runs it. A phone can also connect
to it as a PWA, with the same screens. Studio is a React, Vite and TypeScript app and runs
separately from Core.

## Run live monitoring

From the project you want to follow, run `nativ studio` in a terminal. The browser opens and
signs you in as owner. To connect a phone, open **Settings**, then **Devices**, and choose
**Connect a phone**.

Studio developers run the host from this repository instead. Start Core with
`nativ studio --legacy --no-open` in a second terminal, then run `npm ci`, `npm run build` and
`npm run host`. Type `pair` at the Studio prompt and enter the code at
[127.0.0.1:4790](http://127.0.0.1:4790). See "For Studio developers" in the guide below.

The [live monitoring guide](docs/live-monitoring.md) covers owner access, model changes,
private HTTPS access from an iPhone, offline storage, device revocation and optional alerts.
Exception approvals stay on the host in Phase 1.

## Run the demo locally

Use Node.js 22.18 or later and npm. This project was tested on Node.js 24.

```sh
npm ci
npm run dev
```

## Try the demo flow

1. Open **Overview**. Select a release count to filter tasks, or open **Needs attention** to inspect three failed checks.
2. Open **Backend** and choose **Change Backend model**. Turn off **Use Worker default**, pick a model and save. Task #87 keeps its original model. Search for #90 to see the new assignment on the queued task.
3. Use **Agents** to change the timeline scale, **Activity** to inspect events, and **Models** to review defaults and overrides.
4. Open the **Demo** menu for the completed, offline and viewer states, light mode and reduced transparency. Offline and viewer access disable saving.
5. On a phone, drag across the tab bar or swipe between screens. Swipe right in a detail to go back. On the desktop, use Command-K or Control-K to find a task and Escape to dismiss a panel.

## Install and test the static demo

```sh
npm run build
npm run preview
```

Serve the contents of `dist/` at the root of an HTTPS origin, or use the localhost preview on your computer. Open the page once while online so the service worker can cache its assets. On iPhone, use Safari's **Share → Add to Home Screen → Open as Web App**. On macOS, use **Add to Dock** in Safari. On Windows, use the install command in Edge.

The service worker precaches only application files. Both `npm run dev` and `npm run preview`
open the sample release. Demo model choices apply only to future demo runs in this browser.
Use `npm run host` for a paired live project.

## Checks

```sh
npm test
npx playwright install chromium
npm run test:e2e
npm run test:storybook
```

The browser suite uses temporary loopback fixtures for the demo and live flows. It covers pairing,
revocation, project updates, model changes, offline reload, notifications, responsive navigation
and accessibility. The Core and push fixtures keep real settings and devices untouched.

## Design system

Run `npm run storybook` to browse the components at [localhost:6006](http://localhost:6006). The toolbar switches between light and dark themes and glass and solid materials. Use `npm run build-storybook` to produce a standalone catalog in `storybook-static/`. Only `dist/` ships with the PWA.

See the [component guide](docs/design-system.md) for examples, behavior and checks. The [Studio product plan](docs/supervisor-first.md) tracks the design system, live monitoring and remaining Supervisor work.

Studio reuses the nativ wordmark, role marks and Inter typography from the glass prototype. Task panels use solid colors, and the sidebar and floating tab bar use translucent materials. The browser layout adapts to the viewport without simulated device chrome. The interface has a solid fallback and follows reduced-motion settings.
