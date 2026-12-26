import { NO_ECOSYSTEM_CHECK } from './ecosystem-detector.js';

export const NO_REAL_CHECK = 'No real check found for this project';
export const SET_CHECK_HINT =
  'Name the command that runs your tests and set it with: nativ plan edit <taskId> --verify "<command>"';

// The starter check passes in any git repository, so it proves nothing about the code.
export function isPlaceholderCheck(command: string | undefined): boolean {
  return command?.trim() === NO_ECOSYSTEM_CHECK;
}

// The programs a check runs: the first word of each `&&` part, leaving out cd and project scripts like ./gradlew.
export function checkTools(command: string): string[] {
  const firstWords = command.split('&&').map((part) => part.trim().split(/\s+/)[0]);
  const tools = firstWords.filter((word) => word && word !== 'cd' && !/[./\\]/.test(word));
  return [...new Set(tools)];
}
