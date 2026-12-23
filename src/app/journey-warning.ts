// Warns when a task changes screen files but its acceptance map has no journey check.
import type { AcceptanceMap } from '../modules/state/index.js';

const SCREEN_EXTENSION = /\.(tsx|jsx|vue|svelte|astro|html)$/i;
const NOT_SCREEN = /\.(test|spec|stories)\.[^/]+$|(^|\/)(tests|test|e2e|__tests__)\//i;

const WARNING = 'Task changes screen files but has no journey check. '
  + 'If it adds or changes a user action, add one with an acceptance map; '
  + 'if it changes only styles or text, ignore this.';

function isScreenFile(file: string): boolean {
  return SCREEN_EXTENSION.test(file) && !NOT_SCREEN.test(file);
}

/** The warning text, or null when no screen file is listed or a journey check exists. */
export function missingJourneyWarning(files: string[], map: AcceptanceMap | undefined): string | null {
  if (!files.some(isScreenFile)) return null;
  const hasJourney = Object.values(map?.checks ?? {}).some((check) => check.kind === 'journey');
  return hasJourney ? null : WARNING;
}
