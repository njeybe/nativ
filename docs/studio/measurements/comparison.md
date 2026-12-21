# Studio Phase 1: before and after

Before: 833702fff3ac1f8a5bc9c6d54ce52e413e97532a (v3.8.2). After: fed52399be73ff605742bc0703c2d53dd1cf5ef6 (v3.8.2).

| Metric | Before | After | Delta | Delta % |
| --- | --- | --- | --- | --- |
| CLI --version median (ms) | 202.83 | 210.45 | +7.62 | 3.76% |
| CLI status median (ms) | 211.34 | 217.77 | +6.43 | 3.04% |
| CLI task next median (ms) | 281.37 | 291.1 | +9.73 | 3.46% |
| task start+complete median (ms) | 624.73 | 667.61 | +42.88 | 6.86% |
| packed size (bytes) | 1317168 | 1320333 | +3165 | 0.24% |
| unpacked size (bytes) | 4380008 | 4396639 | +16631 | 0.38% |
| package file count | 1307 | 1309 | +2 | 0.15% |
| installed size (bytes) | 44148221 | 44164852 | +16631 | 0.04% |
| installed package count | 138 | 138 | 0 | 0% |
| tests passed | 586 | 590 | +4 | 0.68% |
| tests total | 586 | 590 | +4 | 0.68% |

Limits: startup median over 10% and 15 ms slower; size growth over the studio-api module plus wiring (17314 bytes); any lower test count.

Core metrics are within noise. Package growth is explained by the compiled studio-api module.

## Reproduce

```bash
npm run build
node scripts/studio-baseline.mjs --out docs/studio/measurements/after.json
node scripts/studio-baseline.mjs --compare docs/studio/measurements/before.json docs/studio/measurements/after.json
```
