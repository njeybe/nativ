import path from 'node:path';
import pc from 'picocolors';
import { validateContracts } from '../tools/validate.js';
import { checkFeatureMap, planStore } from '../modules/plan/index.js';

// Lines for an invalid feature map and journey checks naming a feature the map lacks.
function featureMapLines(root: string): string[] {
  const plan = planStore.readPlan(root);
  const map = plan?.featureMap;
  if (!plan || !map) return [];
  const lines = checkFeatureMap(map).map((p) => pc.red(`  ✖ ${p.path}: ${p.message}`));
  const known = map.features ?? {};
  for (const task of plan.milestones.flatMap((m) => m.tasks ?? [])) {
    for (const [name, check] of Object.entries(task.acceptanceMap?.checks ?? {})) {
      const feature = check.journey?.feature;
      if (check.kind !== 'journey' || !feature || Object.hasOwn(known, feature)) continue;
      lines.push(pc.red(`  ✖ ${task.id} check ${name}: journey feature "${feature}" is not in the feature map`));
    }
  }
  return lines;
}

export async function runValidate(targetDirArg?: string, options: { strict?: boolean } = {}) {
  const { lines, failed } = validateContracts(targetDirArg, options);
  const root = path.resolve(targetDirArg || process.cwd());
  const mapLines = featureMapLines(root);
  if (mapLines.length) lines.push(pc.bold('\nFeature map:'), ...mapLines);
  console.log(lines.join('\n'));
  if (failed || mapLines.length) process.exitCode = 1;
}
