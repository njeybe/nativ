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
