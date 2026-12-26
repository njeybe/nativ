// Suggests a property check for a criterion that states a rule. It only suggests: no outcome changes.
import { parseCriterion } from '../modules/plan/index.js';
import type { AcceptanceMap } from '../modules/state/index.js';

const RULE_WORDS = /\b(never|always|for\s+(any|every|all)|at\s+(most|least)|same\s+result|no\s+two|whatever)\b/i;
const LISTED_MAX = 3;
const ADVICE = 'A property check tries many generated inputs: see docs/evidence.md, Property checks. '
  + 'Example tests are fine too.';

/** A criterion already proved by a property check, or judged by a person, needs no suggestion. */
function needsNoSuggestion(id: string, map: AcceptanceMap | undefined): boolean {
  const requirement = map?.criteria?.[id];
  if (requirement?.review) return true;
  return (requirement?.evidence ?? []).some((entry) => map?.checks?.[entry.check]?.kind === 'property');
}

/** The suggestion text, or null when no criterion states a rule without a property check. */
export function propertyHint(criteria: string[], map: AcceptanceMap | undefined): string | null {
  const ids = criteria
    .map(parseCriterion)
    .filter((c) => RULE_WORDS.test(c.text) && !needsNoSuggestion(c.id, map))
    .map((c) => c.id);
  if (ids.length === 0) return null;
  const listed = ids.slice(0, LISTED_MAX).join(', ');
  const more = ids.length > LISTED_MAX ? ` and ${ids.length - LISTED_MAX} more` : '';
  const verb = ids.length === 1 ? 'states' : 'state';
  return `${listed}${more} ${verb} a rule for every input. ${ADVICE}`;
}
