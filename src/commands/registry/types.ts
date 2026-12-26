// One record per command: the CLI shape, the MCP tool, who may run it and how to load it.
export interface OptionSpec {
  flags: string;
  help: string;
  parser?: (value: string, previous?: unknown) => unknown;
  default?: string | boolean | string[];
  humanOnly?: boolean;
  // Commander requiredOption: the command errors when it is missing.
  required?: boolean;
}

export interface CliSpec {
  // Command words, parent group first, e.g. ['db', 'status'].
  path: string[];
  // Command name plus its arguments, e.g. 'status [targetDir]'.
  usage: string;
  description: string;
  aliases?: string[];
  // The new command name when this whole record is deprecated, e.g. 'run status'.
  replacedBy?: string;
  // The new command name for each deprecated alias, e.g. { replay: 'runs show' }.
  aliasReplacedBy?: Record<string, string>;
  // The subcommand a bare group runs, e.g. digest list.
  isDefault?: boolean;
  options: OptionSpec[];
}

export type CommandHandler = (...args: never[]) => unknown;

export interface CommandRecord {
  id: string;
  // Absent for a tool that exists only over MCP.
  cli?: CliSpec;
  // Base name as registered in server.ts, without the nativ_ prefix; null when none.
  mcpTool: string | null;
  humanOnly: boolean;
  // Role ids allowed to run it: empty for human-only commands.
  roles: string[];
  load: () => Promise<CommandHandler>;
}

export interface GroupSpec {
  name: string;
  description: string;
}
