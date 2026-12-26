# nativ Studio

A website that follows one nativ project on the computer that runs it. It runs only on this
computer, at `127.0.0.1`. Studio is a React, Vite and TypeScript app and runs separately from
Core.

## Run live monitoring

From the project you want to follow, run `nativ studio` in a terminal. The browser opens and
signs you in. Studio reads the project only through that terminal's host, so keep the terminal
open while you use Studio.

The [live monitoring guide](docs/live-monitoring.md) covers sign-in, the pages, decisions and
controls, what to do when data is missing, and security. Sensitive requests stay on the
computer.

## Work on the Studio app

Use Node.js 22.18 or later and npm. This project was tested on Node.js 24.

```sh
cd studio
npm ci
npm run dev
```

`npm run dev` serves the app at `127.0.0.1:5173` for layout work. The pages need a running
host, so open them through `nativ studio` when you check live data.

To build the app, run `npm run build` in `studio/`. From the repository root, `npm run build-studio`
puts the built Studio where the npm package ships it.

## Checks

Run these in `studio/`:

```sh
npm test
npx playwright install chromium
npm run test:e2e
npm run test:storybook
```

`npm test` runs the unit tests. `npm run test:e2e` builds the app and runs the browser suite.
The browser suite uses temporary loopback fixtures for the live flows. The fixtures keep real
settings untouched.

## Design system

Run `npm run storybook` to browse the components at [localhost:6006](http://localhost:6006). The toolbar switches between light and dark themes and glass and solid materials. Use `npm run build-storybook` to produce a standalone catalog in `storybook-static/`. Only `dist/` ships with Studio.

See the [component guide](docs/design-system.md) for examples, behavior and checks. The [Studio product plan](docs/supervisor-first.md) tracks the design system, live monitoring and remaining Supervisor work.

Studio reuses the nativ wordmark, role marks and Inter typography from the glass prototype. Task panels use solid colors, and the sidebar and floating tab bar use translucent materials. The browser layout adapts to the viewport without simulated device chrome. The interface has a solid fallback and follows reduced-motion settings.
