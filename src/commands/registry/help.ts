// Root help: a short grouped view, plus advanced and full listings built from the command records.
import type { Command } from 'commander';
import type { CliSpec, CommandRecord } from './types.js';

type Entry = [name: string, summary: string];

const PRIMARY: [title: string, commands: Entry[]][] = [
  ['Getting started', [
    ['init', 'Set up nativ in this project'],
    ['doctor', 'Check the setup and suggest repairs'],
  ]],
  ['Development', [
    ['plan', 'Review and change the plan'],
    ['run', 'Start the queue or check, pause and stop a run'],
    ['status', 'Show progress across milestones'],
    ['verify', 'Run task verification checks'],
  ]],
  ['Management', [
    ['review', 'Run agent reviews of pending proposals'],
    ['config', 'Show settings and how to change them'],
    ['studio', 'Open the local web dashboard'],
    ['update', 'Refresh nativ files to the latest templates'],
  ]],
];

const RELATED: Record<string, string[]> = {
  plan: ['task', 'milestone'],
  verify: ['checks', 'check', 'validate'],
  review: ['evidence', 'decide', 'digest'],
};

const columns = (rows: Entry[]): string[] => {
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows.map(([name, text]) => `  ${name.padEnd(width)}  ${text}`);
};

function rootHelp(program: Command): string {
  const options: Entry[] = program.options.map((o) => [o.flags, o.description]);
  options.push(['-h, --help', 'display help for command']);
  const lines = [`Usage: nativ ${program.usage()}`, '', program.description(), ''];
  for (const [title, commands] of PRIMARY) lines.push(`${title}:`, ...columns(commands), '');
  lines.push('Options:', ...columns(options), '');
  lines.push('Run nativ with no command for a summary of this project.');
  lines.push('Run nativ help <command> for the details of one command.');
  return `${lines.join('\n')}\n`;
}

function aliasNote(cli: CliSpec, alias: string, parent: string[]): string {
  const name = [...parent, alias].join(' ');
  return cli.aliasReplacedBy?.[alias] ? `deprecated alias: ${name}` : `alias: ${name}`;
}

function entryOf(record: CommandRecord): Entry {
  const cli = record.cli!;
  const parent = cli.path.slice(0, -1);
  const notes = (cli.aliases ?? []).map((alias) => aliasNote(cli, alias, parent));
  if (cli.replacedBy) notes.unshift(`deprecated: use ${cli.replacedBy}`);
  if (cli.isDefault) notes.push(`also: ${parent.join(' ')}`);
  const suffix = notes.length ? ` (${notes.join(', ')})` : '';
  return [[...parent, cli.usage].join(' '), `${cli.description}${suffix}`];
}

// Without `all`, the commands the root help already shows are left out.
function listing(records: CommandRecord[], all: boolean): string {
  const shown = new Set(PRIMARY.flatMap(([, commands]) => commands.map(([name]) => name)));
  const commands = records.filter((r) => r.cli);
  const nested = new Set(commands.filter((r) => r.cli!.path.length > 1).map((r) => r.cli!.path[0]));
  const groups = new Map<string, Entry[]>();
  for (const record of commands) {
    const [first] = record.cli!.path;
    if (!all && record.cli!.path.length === 1 && shown.has(first)) continue;
    const title = nested.has(first) ? first : 'general';
    groups.set(title, [...(groups.get(title) ?? []), entryOf(record)]);
  }
  const lines = [all ? 'Every command and alias:' : 'Commands not shown by nativ --help:', ''];
  for (const [title, rows] of groups) lines.push(`${title}:`, ...columns(rows), '');
  lines.push('Run nativ help <command> for the details of one command.');
  return `${lines.join('\n')}\n`;
}

function addListing(program: Command, records: CommandRecord[], flag: string, all: boolean): void {
  const what = all ? 'list every command path and alias' : 'list the commands not shown here';
  program.option(`--${flag}`, what);
  program.on(`option:${flag}`, () => {
    program.helpInformation = () => listing(records, all);
    program.help();
  });
}

export function installHelp(program: Command, records: CommandRecord[]): void {
  addListing(program, records, 'help-advanced', false);
  addListing(program, records, 'help-all', true);
  program.helpInformation = () => rootHelp(program);
  for (const [name, related] of Object.entries(RELATED)) {
    const links = related.map((r) => `nativ ${r}`).join(', ');
    program.commands.find((c) => c.name() === name)?.addHelpText('after', `\nRelated: ${links}`);
  }
}
