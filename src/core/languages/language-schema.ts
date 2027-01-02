import { z } from 'zod';

const patternList = z.array(z.string());

export const languageSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    name: z.string().min(1),
    formatVersion: z.literal(1),
    extensions: z.array(z.string().regex(/^\.[a-z0-9]+$/)).min(1),
    tests: z
      .object({
        assertions: patternList,
        cases: patternList,
        skipped: patternList,
        focused: patternList,
      })
      .strict(),
  })
  .strict();

export type LanguageDefinition = z.infer<typeof languageSchema>;

/** Parses one language; the error names the file, the field and any pattern that does not compile. */
export function parseLanguage(raw: unknown, file: string): LanguageDefinition {
  const result = languageSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid language ${file}: ${issues.join('; ')}`);
  }
  for (const [field, patterns] of Object.entries(result.data.tests)) {
    for (const pattern of patterns) checkPattern(pattern, `tests.${field}`, file);
  }
  return result.data;
}

function checkPattern(pattern: string, field: string, file: string): void {
  try {
    new RegExp(pattern, 'gm');
  } catch (err) {
    const reason = (err as Error).message;
    throw new Error(`Invalid language ${file}: ${field}: pattern "${pattern}" does not compile: ${reason}`);
  }
}
