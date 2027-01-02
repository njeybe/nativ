import { z } from 'zod';

const patternList = z.array(z.string());
const marker = z.string().min(1);

const stringSyntax = z
  .object({
    open: marker,
    close: marker,
    multiline: z.boolean().optional(),
    escape: marker.optional(),
  })
  .strict();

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
      .strict()
      .optional(),
    syntax: z
      .object({
        lineComments: z.array(marker),
        blockComments: z.array(z.tuple([marker, marker])),
        strings: z.array(stringSyntax),
        regexLiterals: z.boolean().optional(),
        // Markers that open a comment only where a line starts, as Ruby's =begin does.
        atLineStart: z.array(marker).optional(),
        // Markers that look like a comment but are code, as PHP's #[ attribute does.
        notComments: z.array(marker).optional(),
      })
      .strict()
      .optional(),
    warnTests: z
      .object({
        files: patternList,
        assertions: patternList,
        cases: patternList,
        skipped: patternList,
        focused: patternList,
        alwaysTrue: patternList,
        earlyReturn: patternList,
      })
      .strict()
      .optional(),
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
  checkPatterns(result.data.tests, 'tests', file);
  checkPatterns(result.data.warnTests, 'warnTests', file);
  return result.data;
}

function checkPatterns(
  lists: Record<string, string[]> | undefined,
  section: string,
  file: string,
): void {
  if (!lists) return;
  for (const [field, patterns] of Object.entries(lists)) {
    for (const pattern of patterns) checkPattern(pattern, `${section}.${field}`, file);
  }
}

function checkPattern(pattern: string, field: string, file: string): void {
  try {
    new RegExp(pattern, 'gm');
  } catch (err) {
    const reason = (err as Error).message;
    throw new Error(`Invalid language ${file}: ${field}: pattern "${pattern}" does not compile: ${reason}`);
  }
}
