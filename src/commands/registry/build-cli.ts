import type { Command } from 'commander';
import type { CommandRecord, GroupSpec, OptionSpec } from './types.js';

function addOption(cmd: Command, spec: OptionSpec): void {
  const add = (spec.required ? cmd.requiredOption : cmd.option).bind(cmd) as (...a: unknown[]) => Command;
  if (spec.parser && spec.default !== undefined) {
    add(spec.flags, spec.help, spec.parser, spec.default);
    return;
  }
  if (spec.parser) {
    add(spec.flags, spec.help, spec.parser);
    return;
  }
  if (spec.default !== undefined) {
    add(spec.flags, spec.help, spec.default);
    return;
  }
  add(spec.flags, spec.help);
}

function findOrAddGroup(program: Command, groups: GroupSpec[], name: string): Command {
  const existing = program.commands.find((c) => c.name() === name);
  if (existing) return existing;
  const group = groups.find((g) => g.name === name);
  if (!group) throw new Error(`No group description for command "${name}"`);
  return program.command(name).description(group.description);
}

function addRecord(parent: Command, record: CommandRecord): void {
  const { cli } = record;
  if (!cli) return;
  const cmd = cli.isDefault ? parent.command(cli.usage, { isDefault: true }) : parent.command(cli.usage);
  for (const alias of cli.aliases ?? []) cmd.alias(alias);
  if (cli.path[0] === 'run' || record.id === 'config') cmd.allowExcessArguments(false);
  if (record.id === 'run') {
    cmd.helpCommand(true);
    // Commander accepts parent options on either side of a subcommand.
    cmd.hook('preSubcommand', (run, control) => {
      const startFlag = run.options.find((opt) => run.getOptionValueSource(opt.attributeName()) === 'cli');
      if (startFlag) run.error(`error: ${startFlag.long} is for starting a run, invalid for run ${control.name()}`);
    });
  }
  cmd.description(cli.description);
  for (const option of cli.options) addOption(cmd, option);
  cmd.action(async (...args: unknown[]) => {
    const handler = await record.load();
    // The last argument is the Commander command object.
    await (handler as (...a: unknown[]) => unknown)(...args.slice(0, -1));
  });
}

// Adds each record under its parent group, creating the group on first use.
export function buildCli(program: Command, records: CommandRecord[], groups: GroupSpec[]): void {
  for (const record of records) {
    const path = record.cli?.path;
    if (!path) continue;
    const parent = path.length > 1 ? findOrAddGroup(program, groups, path[0]) : program;
    addRecord(parent, record);
  }
}
