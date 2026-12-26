export const loadRuleEngine = () => import('./run-rules.js');

export { checkModuleMap, loadModuleMap, moduleOf, overlaps } from './module-map.js';
export type { ModuleMap, ModuleProblem, ModuleSpec } from './module-map.js';
