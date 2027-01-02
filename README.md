# nativ

**Keep your AI coding agents on plan, in scope and honest, in whichever tool you use.**

[![npm](https://img.shields.io/npm/v/@njeybe/nativ)](https://www.npmjs.com/package/@njeybe/nativ)
[![CI](https://github.com/njeybe/nativ/actions/workflows/ci.yml/badge.svg)](https://github.com/njeybe/nativ/actions/workflows/ci.yml)
![license](https://img.shields.io/badge/license-MIT-blue)
![node](https://img.shields.io/badge/node-%3E%3D20-339933)

## Demo

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/demo-dark.svg">
  <img alt="Terminal demo: nativ shows the next task, an agent is stopped from editing outside its task, and task complete passes." src="docs/assets/demo-light.svg">
</picture>

A terminal session: nativ hands out a task, blocks an edit outside its scope, and completes the task only when its checks pass.

## Features

- **Agents stay in scope.** An agent may change only the files its task names. Anything else is blocked, or only flagged in `warn` mode.
- **Code follows your design.** Your database, API and screen designs are written down once, and `nativ contract diff` finds code that drifted from them.
- **"Done" means done.** A task completes only after nativ runs its checks itself. An agent cannot just say they passed.
- **Work you can check.** Studio shows every agent at work, and a pull request can carry an evidence pack with the riskiest files first.
- **One rulebook for your tools.** Claude Code, Codex CLI, Gemini CLI, Cursor, OpenCode and Antigravity, plus any tool that reads `AGENTS.md` or uses MCP.

## Quick start

You need Node.js 20 or newer and Git. Other ways to install are in [docs/installation.md](docs/installation.md).

**1. Install nativ.**

```bash
npm install -g @njeybe/nativ
nativ --version
```

**2. Set up your project.**

```bash
cd your-project
nativ init
```

`init` detects the project, runs setup and creates the plan and contracts outside your repository.
It also scans code style in supported projects. To start with an empty plan and no contracts,
use `nativ init --lite`. [What init writes](docs/installation.md#what-init-does)

**3. Check that everything is connected.**

```bash
nativ doctor
```

Open Claude Code in the project once and accept the prompt to trust the folder.

**4. Start working.** Ask your agent in plain words, for example:

- "Map this codebase with the explorer." (for existing code)
- "Design a booking feature with the architect."
- "Run the next task." or "Work through the plan."

Run `nativ` at any time to see progress, blockers and suggested next steps. To work through an
approved plan from the terminal, start the queue with `nativ run`. Use `nativ run --detach` to
get your prompt back immediately, then `nativ run status` to check on the workers.

## Usage and configuration

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
  <img alt="Architecture: Studio, the CLI, MCP tools and the queue reach the nativ core, which keeps the state folder. AI tools reach it through hooks." src="docs/assets/architecture-light.svg">
</picture>

Studio, the CLI, the MCP tools and the queue all work through one core, which keeps the plan, contracts and records in a state folder outside your repository. AI tools reach the core through hooks. Each task passes a gate, `nativ task complete`, that runs its checks before the task counts as done.

### Common workflows

- **Map existing code.** On existing code, the explorer maps what is already there.
- **Design and plan.** The architect writes the contracts and waits for your yes, then adds tasks, each with its files, its checks and a "done when" list.
- **Build and check.** The project manager gives each task to a worker. nativ runs the task's checks before it marks the task done.
- **Review and tidy up.** The verifier checks the finished milestone. `nativ milestone archive` runs the full test suite, then moves the milestone's tasks to an archive file and leaves a one-line summary in the plan.

The full day is in [A typical day](docs/how-it-works.md#a-typical-day).

### Key settings

- **`enforcement`** in the project's config.json (`nativ where` prints its folder): `block` (the default) stops a change that steps outside the task and tells the agent why. `warn` lets it through with the reason.
- **Role models:** pick each role's provider and model on the Studio **Models & providers** page, or in a terminal with `nativ models set <role> --provider <route> --model <id>`.
- **`checks.project`** in the project's config.json (`nativ where` prints its folder): quick commands that `task complete` runs after each task's own check, such as module-boundary checks. Only you can change it, with `nativ settings set checks.project`.

### Common commands

`nativ --help` groups ten everyday commands by purpose. Use `nativ --help-advanced` for the
remaining commands or `nativ --help-all` for every command and alias.

| Command | What it does |
| :--- | :--- |
| `nativ init` | Set nativ up in a project |
| `nativ doctor` | Check that everything is connected; `--fix` repairs what it can |
| `nativ plan --help` | Find plan changes, task commands and milestones |
| `nativ run` | Start the queue for the current plan |
| `nativ status` | Progress for each milestone |
| `nativ verify` | Run the checks for a task, a milestone or everything |
| `nativ review` | Have agents review pending proposals |
| `nativ config` | Inspect settings and find the commands that change them |
| `nativ studio` | Open the Studio in your browser; `--legacy` opens the previous one |
| `nativ update` | Refresh nativ's files and hooks in a project after you upgrade |

See the [command reference](docs/reference.md#command-map) for the full list.

### Links

- [How it works](docs/how-it-works.md): the roles, the parts, one task step by step, and the tools nativ connects to
- [Configuration](docs/configuration.md): Studio, hands-free runs, strictness, models and safety
- [Installation](docs/installation.md): other ways to install, updating and troubleshooting
- [Full reference](docs/reference.md): every command, setting and guardrail, and [notes for maintainers](docs/reference.md#for-maintainers)
- [Queue](docs/queue.md), [Self-healing](docs/self-healing.md), [Check packs](docs/check-packs.md), [Language files](docs/languages.md) and [Provider CLIs](docs/provider-clis.md)
- [CHANGELOG](CHANGELOG.md)

## Limitations and non-goals

**A good fit if you:**

- build an app with a database, an API and screens, over many sessions;
- have seen agents ignore your schema, edit unrelated files or claim "done" too early;
- use more than one AI tool, or run several agents at once;
- want to leave agents working on their own and check the results later.

**Probably not yet if you:**

- mostly make small, one-off changes, since nativ adds a little structure to every task;
- want no setup at all;
- need a security sandbox. nativ is a guardrail for helpful agents that make mistakes, not a wall against one that tries to break out.

**Supported platforms.** Node.js 20 or newer (22 recommended) and Git. Linux, macOS and Windows. SQLite databases in `nativ db` and Studio need Node.js 22.5 or newer.

**Limits per tool.**

- **Gemini CLI** documents no setting that turns hooks on, so nativ cannot confirm they run.
- **OpenCode** uses a small plugin instead of hooks.
- **Any other tool** follows the rulebook in `AGENTS.md` and nativ's MCP tools. nativ still runs each task's checks before the task can complete.
- **The queue's milestone check** needs Claude Code for now.

**Non-goals.**

- nativ is not an editor or an agent environment. It adds rules and checks to the tools you already use.
- nativ is a guardrail, not a security sandbox. Run untrusted code in a container or a virtual machine. See [SECURITY.md](SECURITY.md).

## Support

- **Bugs and questions:** [GitHub issues](https://github.com/njeybe/nativ/issues).
- **Security:** see [SECURITY.md](SECURITY.md).

## License

MIT (c) JB Natividad. See [LICENSE](LICENSE).

### Third-party notices

- **Phosphor Icons** (`@phosphor-icons/core` 2.1.1) is vendored into Studio under the MIT license:

  ```
  MIT License

  Copyright (c) 2023 Phosphor Icons

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
  ```

- **taste-skill** by Leonxlnx (MIT). The bundled copy keeps its own LICENSE under
  `templates/design/taste/`.
