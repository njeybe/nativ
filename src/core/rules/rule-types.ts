import type { BaselineEntry, BaselineMatch } from './rule-baseline.js';
import type { ImportGraph } from './import-graph.js';
import type { RuleFiles } from './rule-files.js';
import type { ModuleMap } from './module-map.js';

export type RuleMode = 'off' | 'warn' | 'block';

export interface RuleFinding {
  /** Stable id, such as NATIV-ARCH-001. */
  rule: string;
  /** The effective mode; a rule that is off reports nothing. */
  mode: 'warn' | 'block';
  file?: string;
  line?: number;
  /** What was found: "imports pg". */
  message: string;
  /** Why the rule exists. */
  reason: string;
  /** What to do instead. */
  fix: string;
  /** The files that lead to the finding, for a cycle or a re-export. */
  path?: string[];
}

export type RuleCheckName = 'imports' | 'cycles' | 'code' | 'raw-sql' | 'db-tables' | 'design-tokens'
  | 'modules' | 'exports';

export interface ProjectRule {
  id: string;
  check: RuleCheckName;
  mode: RuleMode;
  files: string[];
  except: string[];
  reason: string;
  fix: string;
  forbid?: string[];
  allow?: string[];
  allowTypeImports?: boolean;
}

export interface RuleHit {
  file: string;
  line: number;
  message: string;
  what: string;
  text: string;
  path?: string[];
}

export interface CheckInput {
  rule: ProjectRule;
  files: string[];
  scope: string[];
  graph: ImportGraph;
  source: RuleFiles;
  facts?: import('./contract-facts.js').ContractFacts;
  /** The project's module map; null when the project has none. */
  map?: ModuleMap | null;
  /** Report notes a check adds, such as a listed export that is gone. */
  notes: string[];
}

export type RuleCheck = (input: CheckInput) => RuleHit[];
export interface OpenHit extends RuleHit { rule: ProjectRule }
export interface RuleSummary {
  id: string;
  check: string;
  mode: RuleMode;
  files: number;
  open: number;
  accepted: number;
}
export interface RuleReport {
  rules: RuleSummary[];
  open: OpenHit[];
  notes: string[];
  stale: BaselineEntry[];
  matched: BaselineMatch['matched'];
}
