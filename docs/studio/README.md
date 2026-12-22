# Studio workspace (Phases 1 and 2)

Phase 1 of the Studio split (issue #64) sets up the boundaries. The Studio code lives in `studio/`, a standalone package, and Core does not depend on it. This page covers what is in place and how to check it.

## Layout

- `studio/` has its own `package.json` and `package-lock.json`. There are no root npm workspaces, so Core's install, lockfile and Node 20 CI are unchanged. Studio needs Node 22.18 or newer.
- `studio/host/` is the Studio host. It reads Core over loopback. Its dev servers bind `127.0.0.1` only.
- `src/modules/studio-api/index.ts` is the shared contract. It is one file that imports only `zod`. It holds `STUDIO_API_VERSION`, the response schemas and `checkCompatibility`.
- `studio/design`, `studio/docs`, `studio/stories`, `studio/public` and `studio/src` are the approved design and are kept as imported.

## Version check

At startup the host calls `GET /api/pipeline/version` on the Core port and compares the server's API version with its own. If the majors differ, or the server's minor is older, or the route is missing (an older Core), the host exits with a non-zero code and one message that names both versions. The browser UI is not served in that case.

## Contract change rules

- Adding an optional field or a route is a minor bump.
- Removing or renaming a field or a route, or changing a type, is a major bump.

The host validates each Core response it uses with the shared schemas. A bad shape gives an error that names the route.

## Checks

- `node tests/run-all.mjs` runs Core's suite, including the Studio API contract test (`tests/test-studio-api-contract.mjs`), the Studio boundary rules (`tests/test-studio-boundaries.mjs`), the package-contents test and the no-Studio CLI test.
- `npm --prefix studio ci`, then `npm --prefix studio run build`, `npm --prefix studio test`, `npm --prefix studio run test:e2e` and `npm --prefix studio run test:storybook` run the Studio package. `.github/workflows/studio.yml` runs them on pushes and pull requests to `main` and `dev`, when `studio/**` or the contract module changes.
- `node scripts/check-prod-install.mjs` packs the package and installs it with `--omit=dev`. It needs network access, so it is not in the unit suite.

The boundary rules in `tests/test-studio-boundaries.mjs` are checks on tracked files. They are not a sandbox.

## Measurements

`scripts/studio-baseline.mjs` measures Core's startup, task commands, package size and test results on a temp fixture. It uses temp state only. The before and after runs and their comparison are in [measurements/comparison.md](measurements/comparison.md). Reproduce with:

```bash
npm run build
node scripts/studio-baseline.mjs --out docs/studio/measurements/after.json
node scripts/studio-baseline.mjs --compare docs/studio/measurements/before.json docs/studio/measurements/after.json
```

## Migration and rollback

- The design source was copied in from the sibling checkout `../nativ-studio/`. That checkout is left untouched as the migration backup.
- A checksummed snapshot is kept outside the repo at `../backups/nativ-studio-2026-12-20.tar.gz`, relative to the repo's parent folder. Its SHA-256 is `f56db53af29318697136f7070a27f306fd169de77ffd7b3eec29f4299f8ecb17`. A per-file list, `../backups/nativ-studio-2026-12-20.files.sha256` (157 files), sits next to it. The snapshot excludes `node_modules`, `dist`, `storybook-static`, test results, `.git`, and env and local files.
- The verbatim import is commit `7ea45af` (ref studio/import). Every later change to `studio/` is a reviewed task.
- To roll back before the pull request merges, delete branch studio/phase-1. Nothing is on `dev` or `main` yet.
- To roll back after the merge, revert the merge. The Core part is small: `src/modules/studio-api`, `GET /api/pipeline/version`, the module-map and surface entries, the new tests, and `.github/workflows/studio.yml`.
- The legacy Studio UI is still available as `nativ studio --legacy` and `nativ db ui`.
- To restore the source, extract the tarball and check it with `sha256sum -c` against the file list.

## Phase 2: one command

- `npm run build-studio` packages Studio into `dist/studio` (the host and the web files). The npm package ships that folder.
- `nativ studio` starts Core in the terminal and runs the host as a separate process. The browser opens signed in as owner. See [live monitoring](../../studio/docs/live-monitoring.md).
- Checks: `node scripts/build-studio.mjs --check` and `node scripts/check-studio-launch.mjs`.

## Remaining gaps

- `web-push` stays optional. Decision alerts need `npm install -g web-push`.
- Still open: visible offline and wrong-version states (milestone B) and Windows runs of the launcher (milestone C).
- An incompatible Core makes the host exit with a message. A UI state for that is still to come (milestone B).
- When settings or providers are unreadable, the dashboard keeps showing and logs one line per route. This is the owner's choice. A visible error state is still to come (Codex).
- The Studio API is guarded by `data/surface.json` and the shared contract. `.ai/api_contracts.json` still lists only the starter routes, and `nativ contract diff` does not read the Studio server's switch routes.
- The Studio CI runs on Linux only, and the branch has not run in CI yet.
- Style leftovers: a few lines are over 120 characters, and one script header is 4 lines.
