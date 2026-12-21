// The one writer of the project config (.nativ/config.json): every change runs under its file lock.
import fs from 'node:fs';
import { mutateJsonFileSync, resolveState, statePath } from '../state/index.js';

export type ProjectConfig = Record<string, unknown>;

export function projectConfigPath(root: string): string {
  return statePath(resolveState(root), 'config');
}

/** The raw config object, or null when the file is missing, unreadable or not an object. */
export function readProjectConfig(root: string): ProjectConfig | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(projectConfigPath(root), 'utf8').replace(/^\uFEFF/, ''));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Applies `mutate` to the config under the lock and writes it back atomically. */
export function mutateProjectConfig(root: string, mutate: (config: ProjectConfig) => void): void {
  mutateJsonFileSync<ProjectConfig>(projectConfigPath(root), mutate);
}

export function addProjectRule(root: string, rule: { id: string; except?: string[] }): string | null {
  try {
    mutateProjectConfig(root, (config) => {
      const rules = config.rules === undefined ? [] : config.rules;
      if (!Array.isArray(rules)) throw new Error('Setting rules must be a list.');
      if (rules.some((entry) => entry?.id === rule.id)) throw new Error(rule.id + ' is already in rules.');
      const saved = { ...rule };
      if (!saved.except?.length) delete saved.except;
      config.rules = [...rules, saved];
    });
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}
