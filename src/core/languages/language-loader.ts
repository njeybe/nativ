import fs from 'node:fs';
import path from 'node:path';
import { resolveAssetDir } from '../asset-dir.js';
import { parseLanguage, type LanguageDefinition } from './language-schema.js';

/** Loads every *.json language in a folder. A missing folder is an error, never an empty list. */
export function loadLanguagesFrom(dir: string): LanguageDefinition[] {
  if (!fs.existsSync(dir)) throw new Error(`Language folder not found: ${dir}`);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const claimedBy = new Map<string, string>();
  return files.map((name) => {
    const file = path.join(dir, name);
    const language = readLanguage(file);
    for (const extension of language.extensions) {
      const other = claimedBy.get(extension);
      if (other) {
        throw new Error(`Invalid language ${file}: extension "${extension}" is already claimed by ${other}`);
      }
      claimedBy.set(extension, file);
    }
    return language;
  });
}

function readLanguage(file: string): LanguageDefinition {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid language ${file}: not valid JSON (${(err as Error).message})`);
  }
  const language = parseLanguage(raw, file);
  const expected = path.basename(file, '.json');
  if (language.id !== expected) {
    throw new Error(`Invalid language ${file}: id: "${language.id}" must match file name "${expected}"`);
  }
  return language;
}

/** Folder of shipped languages (repo or plugin bundle). Throws, naming the paths, when missing. */
function shippedLanguagesDir(moduleUrl: string): string {
  return path.join(resolveAssetDir(moduleUrl, 'data'), 'languages');
}

const shippedByDir = new Map<string, LanguageDefinition[]>();

/** Languages shipped in data/languages. Each folder is read once per process. */
export function loadShippedLanguages(moduleUrl: string = import.meta.url): LanguageDefinition[] {
  const dir = shippedLanguagesDir(moduleUrl);
  const cached = shippedByDir.get(dir);
  if (cached) return cached;
  const languages = loadLanguagesFrom(dir);
  shippedByDir.set(dir, languages);
  return languages;
}

/** The language that claims this file's extension (case-insensitive), or null. */
export function languageOf(file: string, languages: LanguageDefinition[]): LanguageDefinition | null {
  const extension = path.extname(file).toLowerCase();
  return languages.find((language) => language.extensions.includes(extension)) ?? null;
}
