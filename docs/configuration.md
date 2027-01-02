# Configuration

This page covers Studio, hands-free runs, how strict nativ is, models and safety. Every setting is listed in the [full reference](reference.md#configuration).
See [Project rules](rules.md) to review warnings and block new violations.

Run `nativ config` for a read-only overview of the active profile, models by role, optional parts,
project check count and routing settings. Use `nativ profile` and `nativ parts` to inspect or
switch them. The owner can change models with `nativ models set` and other supported settings with
`nativ settings set` in a terminal.

## Studio

`nativ studio` opens the Studio in your browser at <http://127.0.0.1:4790>. It runs on your machine and loads nothing from the internet. `nativ studio --legacy` opens the previous page at <http://localhost:4983>.

- **Home:** what needs you, which agents are running, and usage and spend.
- **Activity:** a live lane for each agent, with its console and transcript.
- **Review:** the changed files ranked by risk, the decisions waiting for you, and every decision the agents made, with undo.
- **Tasks, Flow and Scorecard:** the plan, how the work connected, and how often each role and model got a task right the first time.
- **Models & providers:** pick the provider, model and effort for each role.

## Run it hands-free

`nativ run --detach` works through the plan in the background, with no chat open. It runs several workers at once, merges each finished task into a branch for its milestone, checks the milestone, updates the docs and archives it. At a usage limit it pauses, then picks up again when the limit resets. It never changes the branch you have checked out: you merge each milestone branch yourself. More in [queue.md](queue.md).

## Choose how strict

- **Profiles** set the overall pace: `prototype` for spikes and hackathons, `solo` for everyday work and `enterprise` for strict review. `enterprise` is used when no profile is set. Only the owner switches it, in a terminal, with `nativ profile solo`; a script with no terminal needs `NATIV_HEADLESS_OVERRIDE=1`. Agents are refused even with that override.
- **Test integrity** (`testIntegrity`) sets whether the test check refuses weakened tests: `prototype` off, `solo` and `enterprise` block. The check has no warn mode. A saved `testIntegrity` wins over the profile, under `prototype` too. The owner sets it with `nativ settings set testIntegrity block` or `off`, in a terminal. See [Test integrity](reference.md#test-integrity).
- **Enforcement** decides what happens when an agent steps outside its task. `block` (the default) stops the change and tells the agent why. `warn` lets it through with the reason, as the `prototype` profile does. The check cannot be switched off: a stored `off` reads as `warn`. The setting is `enforcement` in the project's config.json (in `local/` inside the state folder that `nativ where` prints; `.nativ/config.json` when the project keeps its state in the repo).
- **Parts** let you switch off what you do not use, such as the database tools or Studio: `nativ parts off db`.
- **Acceptance** (`acceptance.mode`) decides whether a task's acceptance criteria must be proven by tests. It starts at `warn`, which only shows results. Turn on `block` once the tasks that matter have a map. See [evidence.md](evidence.md) for how to map criteria, read results and switch the mode step by step. `acceptance.propertyMinRuns` (default 100) is the fewest generated inputs a property check may run with; see [Property checks](evidence.md#property-checks).

## Models

Each role can run on its own provider and model: a strong model for the architect, for example, and a cheaper one for workers. Set them on the Studio **Models & providers** page, under `roles` in the project's config.json (`nativ where` prints its folder), or in a terminal with `nativ models set <role> --provider <route> --model <id>`. Only the owner can run that command; agents are refused. `nativ models` shows which providers you can reach and what each role will use.

nativ never switches providers on its own. In Claude Code, when the project manager starts an agent without naming a model, nativ fills in the one you chose for that role.

nativ's own model calls, such as agent reviews and triage, can use your Claude Code, Codex, Gemini CLI or Antigravity sign-in, or an Anthropic, OpenAI or Google API key set in a `NATIV_*_API_KEY` variable. The queue's milestone check needs Claude Code for now. The details are in [Providers](reference.md#providers).

## Safety

- **Secrets stay on your machine.** Agents cannot read `.env` files, key files or nativ's saved keys. The database tools show structure only, never passwords or rows. A plugin cannot carry permission rules, so `nativ init` also offers to add the secret-file rules to your Claude Code settings, and writes them only after you type yes.
- **You keep the big decisions.** Only you approve destructive database changes, new credentials, releases, weaker guardrails, deleting state and changes to the agreed goals. nativ brings each one to you as a short decision card with a recommended option. For a set time, you can let the project manager decide held plan changes and lessons with `nativ delegate grant`; it ends by itself and `nativ delegate revoke` ends it at once.
- **Honest limits.** nativ is a guardrail, not a sandbox. It stops honest mistakes; it cannot stop a program that sets out to get around it. Run untrusted code in a container or a virtual machine. [SECURITY.md](../SECURITY.md) has the details.

## Common commands

| Command | What it does |
| :--- | :--- |
| `nativ init` | Set nativ up in a project |
| `nativ doctor` | Check that everything is connected; `--fix` repairs what it can |
| `nativ` | See the active milestone, blockers and next steps |
| `nativ config` | Inspect settings and find the commands that change them |
| `nativ status` | Progress for each milestone |
| `nativ task next` | The next task, with only the context it needs |
| `nativ task quick "<goal>"` | Add and start a small one-off task in one step |
| `nativ verify` | Run the checks for a task, a milestone or everything |
| `nativ contract diff` | Code that drifted from the API and screen contracts |
| `nativ evidence <id>` | The evidence for a pull request, ready to paste |
| `nativ risk <id>` | The changed files, riskiest first, with the reasons |
| `nativ scorecard` | How often each role and model got it right the first time, and what it cost |
| `nativ studio` | Open the dashboard |
| `nativ run` | Start the queue |
| `nativ update` | Refresh nativ's files and hooks in a project after you upgrade |
| `nativ delegate grant` | Let the project manager decide held items for a set time (24 hours by default, 14 days at most); you run it in a terminal |

Every command, setting and guardrail is in the [full reference](reference.md).
