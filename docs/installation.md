# Installing nativ

This guide covers installing `nativ`, connecting it to Claude Code, and checking that everything works.

## Prerequisites

| Requirement | Version | Notes |
| :--- | :--- | :--- |
| Node.js | 20 or newer (22 recommended) | SQLite databases in `nativ db` and Studio need 22.5 or newer |
| npm | 9 or newer | Ships with Node.js |
| Git | 2.30 or newer | Needed for `nativ worktree` |
| Claude Code | current | Optional for the CLI itself, required for the agents, hooks and MCP integration |
| OS | Windows, macOS or Linux | |

```bash
node -v
npm -v
git --version
claude --version
```

## Install the CLI

### From npm

```bash
npm install -g @njeybe/nativ
nativ --version
```

The package is `@njeybe/nativ`; the command is `nativ`. To remove it: `npm uninstall -g @njeybe/nativ`.

Firestore is not part of the install. Add its driver only when a project uses a Firestore database: `npm i -g @google-cloud/firestore` for a global nativ, or `npm i @google-cloud/firestore` in the project. Without it, a Firestore connection stops with a message that names this command.

### From a clone (maintainers)

The source repository is public at https://github.com/njeybe/nativ. Clone it and run:

```bash
npm install
npm run build
npm link
```

`npm link` makes `nativ` available everywhere and points it at your clone. Run `npm run watch` in a spare terminal to rebuild on change. On Windows, remove the link with `cmd /c rmdir "%APPDATA%\npm\node_modules\@njeybe\nativ"` rather than `npm uninstall -g`, which can traverse the junction into your clone.

### Without installing

```bash
npx @njeybe/nativ init
npx @njeybe/nativ doctor
```

If you go this way, generate the configuration with `nativ setup --command "npx -y @njeybe/nativ"` so the hooks and MCP server use `npx` too. Note that `npx` starts more slowly, and the enforcement hook runs before every file write, so a global install is better for daily use.

## Connect a project to Claude Code

```bash
cd your-project
nativ init        # scaffolds .ai/ and runs setup
```

Or, in a project that already has `.ai/`:

```bash
nativ setup
```

This writes `.mcp.json`, `.claude/settings.json`, `.claude/agents/`, `AGENTS.md` and `.nativ/config.json`, merging into anything already there. Preview with `nativ setup --dry-run`.

Then:

1. Open Claude Code in the folder and **accept the workspace trust dialog**. Until you do, Claude Code ignores the project's `permissions.allow` entries.
2. Restart Claude Code (or run `/hooks`) if it was already open, so it loads the hooks.
3. Run `nativ doctor`.

If you use Codex, run /hooks in Codex once and choose Trust. Codex also loads nativ's MCP server only once the project is trusted.

### What `init` does

`init` creates the project's plan and contracts. They are kept outside your repository, so your code folder stays clean. Before `init`, nativ keeps nothing in the folder; `nativ where` says the folder is not set up yet. It also adds nativ's checks to the AI tools it finds on your computer, and it only ever adds its own entries: your settings and files are never overwritten.

For Claude Code, `init` prints a one-time command that installs the nativ plugin. Run it inside Claude Code. The plugin brings the checks, the role agents, the MCP tools and the project manager's playbook.

Want to start small? `nativ init --lite` sets up an empty plan with no contracts. You can turn more on later.

### About the plugin

`nativ setup` is the complete route: it writes the agents, the hooks, the MCP entry and the permission rules. A Claude Code plugin cannot ship permission rules, so there is nothing you need to add from it.

The plugin files ship inside the package under `plugin/`. To try them for one session, run `claude --plugin-dir "$(npm root -g)/@njeybe/nativ/plugin"` (PowerShell: `claude --plugin-dir "$(npm root -g)\@njeybe\nativ\plugin"`). They call the `nativ` command, so it must be on your PATH.

## Verify

```bash
nativ doctor
```

A healthy install reports that `nativ` runs, the MCP server, hooks, permissions and agents are in place, and (if Claude Code is installed) that Claude Code connects to the `nativ` MCP server. `nativ doctor --fix` repairs missing or out-of-date files. Warnings are informational; failures are not.

Releases after 2.10.0 are published with npm provenance. Run `npm audit signatures` after installing one to check it. See [SECURITY.md](../SECURITY.md).

Check what the enforcement hook will do:

```bash
nativ hook status
```

## Update

```bash
npm install -g @njeybe/nativ@latest
cd your-project
nativ update
nativ doctor
```

Read the [CHANGELOG](../CHANGELOG.md) before you upgrade across a major version.

`nativ update` refreshes what nativ wrote and you have not touched: the directives, the role guides, the agents, the hooks and the MCP entry. Files you edited are kept and listed; add `--force` to replace them. Your contracts and plan in `.ai/` are never modified. If the tools list in Claude Code looks stale after an update, restart the session, then run `nativ doctor`.

Projects set up before the state-guard change need the new hook matcher, which covers read, search and find tools. `nativ update` adds it. `nativ doctor` reports an older matcher, and `nativ doctor --fix` repairs it. Project state can also move outside the repository; see [Where project state lives](reference.md#where-project-state-lives) in the reference.

Upgrading from 1.x? Read [CHANGELOG.md](../CHANGELOG.md): the `agentj_*` tools and `agentj://` resources were removed, so any config that still calls them must use the `nativ_*` names.

## Other MCP hosts

The same server works with any MCP host. Cursor, Claude Desktop and Antigravity take a config like:

```json
{
  "mcpServers": {
    "nativ": {
      "command": "npx",
      "args": ["-y", "@njeybe/nativ", "mcp", "/absolute/path/to/your/project"]
    }
  }
}
```

With a global install, use `"command": "nativ"` and `"args": ["mcp", "/absolute/path/to/your/project"]`. See `templates/GEMINI.md` for using Antigravity as the architect.

## Troubleshooting

### `nativ doctor` says a `nativ` server is defined in multiple scopes

Claude Code has a `nativ` MCP server in your local or user scope as well as the project's `.mcp.json`, and the other scope wins. Keep the one you want: `claude mcp remove nativ -s local` (or `-s user`).

### The hook or MCP tools are not loaded

Restart Claude Code, accept the workspace trust dialog, then run `nativ doctor --fix`. `claude mcp list` shows whether the `nativ` server connects.

### `nativ doctor` reports that `master_plan.json` cannot be parsed

Role enforcement cannot see the active task in a plan it cannot read. Fix the JSON syntax. (A leading byte-order mark is fine for the hook and doctor.)

### Windows: `nativ.ps1 cannot be loaded because running scripts is disabled`

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

### Windows: `The term 'nativ' is not recognized`

1. Run `npm config get prefix` (usually `C:\Users\<you>\AppData\Roaming\npm`).
2. Make sure that folder is on your `PATH`.
3. Restart the terminal or your editor.

### The hook feels slow

`nativ hook check` should take well under a second. If it does not, check that `nativ` is a global install and not `npx`, and that antivirus is not scanning `node` on every launch.
