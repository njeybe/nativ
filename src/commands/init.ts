import readline from 'node:readline/promises';
import { initProject } from '../tools/init.js';
import type { InitOptions } from '../tools/init.js';
import { applyUserDenyMirror, planUserDenyMirror, resolveCliInvocation } from '../modules/setup/index.js';

export { mixedTraits, setupResultLines } from '../tools/init.js';

export interface InitCommandOptions extends InitOptions {
  /** Overrides the TTY and CI check (tests). */
  interactive?: boolean;
  /** Answers the yes/no question (tests); default reads the terminal. */
  askYesNo?: (question: string) => Promise<string>;
  /** Home folder for the user-level settings (tests pass a temp one). */
  home?: string;
}

function isInteractive(): boolean {
  if (process.env.CI || process.env.NATIV_HEADLESS) return false;
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

async function askTerminal(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

/** Offers the user-level deny rules after the plugin step; writes only on an exact yes. */
export async function offerUserDenyMirror(options: InitCommandOptions): Promise<void> {
  const interactive = options.interactive ?? isInteractive();
  if (!interactive) return;
  const invocation = resolveCliInvocation({ hasBinary: options.detectBinary });
  const plan = planUserDenyMirror(invocation, options.home);
  if (plan.error) {
    console.error(`Skipped the user-level deny rules: ${plan.error}`);
    return;
  }
  if (!plan.missing.length) return;
  console.log(`\nOptional: add these deny rules to ${plan.file}.`);
  console.log(
    'They stop agents from running owner-only commands and reading secret files, ' +
      'in every project on this computer. If you answer yes, nativ makes the change.',
  );
  for (const rule of plan.missing) console.log(`  ${rule}`);
  const ask = options.askYesNo ?? askTerminal;
  const answer = (await ask('Add them? (yes/no) ')).trim();
  if (answer !== 'yes') {
    console.log('No change made to your user-level settings.');
    return;
  }
  const result = applyUserDenyMirror(invocation, { confirmed: true, home: options.home });
  if (!result.written) {
    console.log('Nothing written.');
    return;
  }
  console.log(`Added ${result.missing.length} deny rules to ${result.file}. Nothing else to do.`);
}

/** Runs init; bootstrap options (newId, adopt, confirm, legacyState) pass to initProject. */
export async function runInit(targetDirArg?: string, options: InitCommandOptions = {}) {
  const run = initProject(targetDirArg, options);
  for (const line of run.errors) console.error(line);
  if (run.lines.length) console.log(run.lines.join('\n'));
  if (run.failed) {
    process.exitCode = 1;
    return;
  }
  await offerUserDenyMirror(options);
}
