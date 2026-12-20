# Studio Phase 1: before and after

Before: 833702fff3ac1f8a5bc9c6d54ce52e413e97532a (v3.8.2). After: e006e1e2b6bb5e3521a27e576dbc20450db32181 (v3.8.2).

| Metric | Before | After | Delta | Delta % |
| --- | --- | --- | --- | --- |
| CLI --version median (ms) | 202.83 | 203.02 | +0.19 | 0.09% |
| CLI status median (ms) | 211.34 | 207.91 | -3.43 | -1.62% |
| CLI task next median (ms) | 281.37 | 281.88 | +0.51 | 0.18% |
| task start+complete median (ms) | 624.73 | 647.31 | +22.58 | 3.61% |
| packed size (bytes) | 1317168 | 1319743 | +2575 | 0.2% |
| unpacked size (bytes) | 4380008 | 4391942 | +11934 | 0.27% |
| package file count | 1307 | 1309 | +2 | 0.15% |
| installed size (bytes) | 44148221 | 44160155 | +11934 | 0.03% |
| installed package count | 138 | 138 | 0 | 0% |
| tests passed | 586 | 590 | +4 | 0.68% |
| tests total | 586 | 590 | +4 | 0.68% |

Limits: startup median over 10% and 15 ms slower; size growth over the studio-api module plus wiring (12617 bytes); any lower test count.

Core metrics are within noise. Package growth is explained by the compiled studio-api module.

## Reproduce

```bash
npm run build
node scripts/studio-baseline.mjs --out docs/studio/measurements/after.json
node scripts/studio-baseline.mjs --compare docs/studio/measurements/before.json docs/studio/measurements/after.json
```
