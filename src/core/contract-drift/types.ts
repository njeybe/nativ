// Shapes shared by the API and UI contract drift check.
export type DriftMode = 'warn' | 'block' | 'off';

export type DriftKind = 'undocumented-route' | 'missing-route' | 'ui-missing-file' | 'ui-missing-component';

/** A route found in source code. `mounted` is true when a prefix was resolved for it. */
export interface CodeRoute {
  method: string;
  path: string;
  file: string;
  line: number;
  framework: 'express' | 'fastify' | 'hono' | 'koa' | 'nest' | 'next';
  mounted: boolean;
}

export interface ContractRoute {
  method: string;
  path: string;
  id?: string;
}

export interface UiEntry {
  component: string;
  file: string;
  specLine: number;
}

export interface DriftIssue {
  kind: DriftKind;
  message: string;
  file?: string;
  line?: number;
  method?: string;
  path?: string;
  component?: string;
}

export interface DriftReport {
  api: {
    checked: boolean;
    reason?: string;
    codeRoutes: number;
    contractRoutes: number;
    matched: number;
    /** Languages with a web backend nativ cannot read; a missing route may be served there. */
    notChecked?: string[];
  };
  ui: { checked: boolean; reason?: string; components: number };
  issues: DriftIssue[];
}
