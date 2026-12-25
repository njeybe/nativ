# Studio Phase 2: milestone C measurements

Before: 833702fff3ac1f8a5bc9c6d54ce52e413e97532a (v3.8.2, `before.json`).
After: 0109febf8f82ecc45f901b0513b1d897cda5e45f (local HEAD, not pushed, `phase2-core.json` and `phase2-launch.json`).
Windows: commit b49dc3f9 (pushed), CI run 51103365353, job `launch-windows`, Node 22.

## Core: before.json vs phase2-core.json (Linux)

| Metric | Before | After | Delta | Delta % |
| --- | --- | --- | --- | --- |
| CLI --version median (ms) | 202.83 | 249.36 | +46.53 | +22.9% |
| CLI status median (ms) | 211.34 | 253.81 | +42.47 | +20.1% |
| CLI task next median (ms) | 281.37 | 341.06 | +59.69 | +21.2% |
| task start+complete median (ms) | 624.73 | 790.93 | +166.20 | +26.6% |
| packed size (bytes) | 1317168 | 1705094 | +387926 | +29.5% |
| unpacked size (bytes) | 4380008 | 5637968 | +1257960 | +28.7% |
| package file count | 1307 | 1417 | +110 | +8.4% |
| installed size (bytes) | 44148221 | 45409226 | +1261005 | +2.9% |
| installed package count | 138 | 138 | 0 | 0% |
| tests passed / total | 586 / 586 | not measured | | |

The CLI rows above mix code and machine conditions: the before and after runs were on different days.

### CLI speed side by side (2026-12-23)

Four commits run side by side on the same machine and scratch project, interleaved. Each has 25 counted runs after 2 warm-ups. Values are medians in ms.

| Metric | 833702f (before Phase 1) | 21db1ca (end of Phase 1) | 479e1388 (dev before milestone C) | 0109febf (milestone C) |
| --- | --- | --- | --- | --- |
| CLI --version median (ms) | 232.2 | 230.9 | 256.2 | 251.7 |
| CLI status median (ms) | 233.5 | 235.1 | 260.6 | 255.7 |
| CLI task next median (ms) | 317.1 | 315.9 | 346.8 | 342.5 |

The task start+complete row was not part of this run, so it has no side-by-side value.

- 833702f is about 30 ms slower than its figure in `before.json`. Most of the difference is the machine, not the code.
- The code adds about 20 to 25 ms (8 to 10%). That is inside the comparison limit, which is over 10% and over 15 ms together.
- The added time came in between 21db1ca and 479e1388, from work merged into dev in that span. Which change caused it was not measured.
- Milestone C adds no CLI time: 0109febf is level with 479e1388 or faster.

Size: over the limit (growth over the studio-api module plus wiring, 17314 bytes). Cause: `dist/studio` ships since milestone A. It is 898298 bytes unpacked, about 71% of the 1257960-byte unpacked growth. The remaining growth is not attributed.

## Launch: first snapshot, memory and stop

Linux is `phase2-launch.json`, 10 runs, SIGTERM stop, commit 0109febf.
Windows is CI run 51103365353, 3 runs, hard kill stop, commit b49dc3f9.

| Measure | Before (commit 22bd6505, figure from brief) | After Linux (0109febf) | After Windows (b49dc3f9) |
| --- | --- | --- | --- |
| start to sign-in link median (ms) | not measured | 557.6 | 1014.5 |
| first snapshot median (ms) | 566 | 21.0 | 43.4 |
| second snapshot median (ms) | not measured | 6.7 | 12.0 |
| launcher resident memory median (bytes) | not measured | 118073344 | 91148288 |
| host resident memory median (bytes) | not measured | 98381824 | 62377984 |
| stop to both gone median (ms) | not measured | 68.8 (SIGTERM) | 51.7 (hard kill) |

The Windows first snapshot before this milestone was 4.6 s, on one earlier CI run. That figure is from the brief. It is not in any file in the repo, and the earlier run 51098884059 (commit 22bd6505) has no timing step, so it cannot be checked here.

Per-route first snapshot (after, median ms): Linux `version` 2.7, `tasks` 2.1, `activity` 1.9, `providers` 478.6 (read in background). Windows `version` 2.8, `tasks` 2.9, `providers` 1195.9. The Windows run reports `settings` as slowest.

Caveat: commit 0109febf changes `scripts/studio-launch-timing.mjs` (settings read timing). The Windows run used the older script, so route rows are not strictly comparable.

## Reproduce

```bash
npm run build
npm run build-studio
node scripts/studio-baseline.mjs --skip-tests --out docs/studio/measurements/phase2-core.json
node scripts/studio-launch-timing.mjs --runs 10 --out docs/studio/measurements/phase2-launch.json
gh run view 51103365353 --log   # Windows launch-timing lines, job launch-windows
```
