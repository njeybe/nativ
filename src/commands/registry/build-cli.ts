import type { Command } from 'commander';
import type { CliSpec, CommandRecord, GroupSpec, OptionSpec } from './types.js';

// Commander keeps the typed subcommand name in the parent's args, so an alias can be told apart.
function typedName(cmd: Command): string {
  const [first] = cmd.parent?.args ?? [];
  return cmd.aliases().includes(first) ? first : cmd.name();
}

function deprecationLine(cli: CliSpec, typed: string): string | undefined {
  const replacement = cli.replacedBy ?? cli.aliasReplacedBy?.[typed];
  if (!replacement) return undefined;
  const parent = cli.path.slice(0, -1);
  const old = cli.replacedBy ? cli.path.join(' ') : [...parent, typed].join(' ');
  return `nativ ${old} is deprecated and will be removed in the next major release. Use nativ ${replacement}.`;
}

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
  cmd.description(cli.replacedBy ? `${cli.description} (deprecated: use ${cli.replacedBy})` : cli.description);
  for (const option of cli.options) addOption(cmd, option);
  cmd.action(async (...args: unknown[]) => {
    // Stderr only, so stdout and exit codes stay the same.
    const notice = deprecationLine(cli, typedName(cmd));
    if (notice) console.error(notice);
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
