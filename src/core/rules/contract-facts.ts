import { readFileSync } from 'node:fs';
import { resolveState, statePath } from '../../modules/state/index.js';
import { normalizeColor } from './check-colors.js';

export interface ContractFacts {
  tables: Set<string> | null;
  colors: Map<string, Set<string>> | null;
}

function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function tableNames(raw: string | null): ContractFacts['tables'] {
  if (raw === null) return null;
  const names = new Set<string>();
  try {
    const { tables } = JSON.parse(raw);
    if (tables === undefined) return null;
    if (!tables || typeof tables !== 'object') throw new Error();
    const keys = Array.isArray(tables) ? tables.map((entry) => entry.name) : Object.keys(tables);
    for (const key of keys) {
      if (typeof key !== 'string' || !key.trim()) throw new Error();
      const name = key.trim().toLowerCase();
      if (name !== 'example_entity') names.add(name);
    }
  } catch {
    throw new Error('Could not parse db_schema.json.');
  }
  return names.size ? names : null;
}

function colorTokens(raw: string | null): ContractFacts['colors'] {
  if (!raw) return null;
  const colors = new Map<string, Set<string>>();
  let section = false;
  for (const line of raw.split('\n')) {
    if (/^#{1,2}\s/.test(line)) section = line.trim() === '## Design Tokens';
    if (!section) continue;
    const match = /^\s*(--[\w-]+)\s*:\s*([^;]+);/.exec(line);
    if (!match) continue;
    const value = normalizeColor(match[2]);
    if (!value) continue;
    const values = colors.get(match[1]) ?? new Set<string>();
    values.add(value);
    colors.set(match[1], values);
  }
  return colors.size ? colors : null;
}

export function readContractFacts(root: string): ContractFacts {
  const state = resolveState(root);
  return {
    tables: tableNames(read(statePath(state, 'dbSchema'))),
    colors: colorTokens(read(statePath(state, 'uiSpecs'))),
  };
}
