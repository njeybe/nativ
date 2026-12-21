import { Command } from 'commander';
import { buildCli } from './commands/registry/build-cli.js';
import { installHelp } from './commands/registry/help.js';
import { ALL_GROUPS, ALL_RECORDS } from './commands/registry/index.js';
import { packageVersion } from './core/version.js';
import { registerContractUndo } from './modules/contracts/index.js';

export function createProgram(): Command {
  const program = new Command();

  program
    .name('nativ')
    .description('Role-based multi-agent workflow harness: Claude Code by default, other AI agents pluggable')
    .version(packageVersion());

  buildCli(program, ALL_RECORDS, ALL_GROUPS);
  installHelp(program, ALL_RECORDS);

  return program;
}

export async function run(argv = process.argv) {
  // Leave unknown commands and help to Commander's normal dispatch.
  if (argv.length === 2) {
    const { runOverview } = await import('./commands/overview.js');
    return runOverview();
  }
  registerContractUndo();
  const program = createProgram();
  await program.parseAsync(argv);
}
