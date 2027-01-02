import type { LanguageDefinition } from './language-schema.js';
import { languageOf, loadShippedLanguages } from './language-loader.js';

const NODE_MODULES = /(^|\/)node_modules\//;
const TEST_FOLDER = /(^|\/)(?:__tests__|tests?|specs?)\//i;
const TEST_NAMES = [/[._-](?:test|spec)\.[a-z]+$/i, /(^|\/)test[_-][^/]+$/i];

/** Inside a folder that holds tests: tests, test, specs, spec or __tests__. */
export function inTestFolder(file: string): boolean {
  return TEST_FOLDER.test(file.replace(/\\/g, '/'));
}

/** A name that reads as a test: foo.test.ts, foo_spec.rb or test_foo.py. */
export function hasTestName(file: string): boolean {
  const p = file.replace(/\\/g, '/');
  return TEST_NAMES.some((pattern) => pattern.test(p));
}

/** A test file by the path rules of the integrity check; its language must count tests. */
export function isTestFile(file: string): boolean {
  const p = file.replace(/\\/g, '/');
  if (!languageOf(p, loadShippedLanguages())?.tests || NODE_MODULES.test(p)) return false;
  return inTestFolder(p) || hasTestName(p);
}

/**
 * The language whose rules make this file a test: the integrity-check rules, a matching
 * warnTests.files pattern, or a test folder in a language with warnTests. Null when not a test.
 */
export function recognisedTestLanguage(file: string): LanguageDefinition | null {
  const p = file.replace(/\\/g, '/');
  const language = languageOf(p, loadShippedLanguages());
  if (!language || NODE_MODULES.test(p)) return null;
  if (isTestFile(p)) return language;
  const warn = language.warnTests;
  if (!warn) return null;
  const named = warn.files.some((pattern) => new RegExp(pattern).test(p));
  return named || inTestFolder(p) ? language : null;
}

export function isRecognisedTest(file: string): boolean {
  return recognisedTestLanguage(file) !== null;
}
