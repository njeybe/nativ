# Provider CLIs and APIs

A general reference for the agent CLIs nativ can drive (Claude Code, Codex CLI, Gemini CLI), the Antigravity CLI (nativ route `antigravity-cli`), and their APIs. Facts were gathered from official docs on 2026-11-30. Each fact carries a source key; `UNCONFIRMED` marks a fact the docs did not state or that was not verified.

The provider variables named below are the CLIs' own. nativ's API routes never use the generic names (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`) or keys in `.env` to call a provider; they use `NATIV_*_API_KEY` variables and the system credential store.

## Source key

| Key | Source |
| :--- | :--- |
| G-HOOKS | https://geminicli.com/docs/hooks/reference/ |
| G-HOOKS-OV | https://geminicli.com/docs/hooks/ |
| G-HEAD | https://geminicli.com/docs/cli/headless/ |
| G-REF | https://geminicli.com/docs/cli/cli-reference/ |
| G-AUTH | https://geminicli.com/docs/get-started/authentication/ |
| G-SESS | https://geminicli.com/docs/cli/session-management/ |
| G-GEN | https://geminicli.com/docs/cli/generation-settings/ |
| G-SUB | https://geminicli.com/docs/core/subagents/ |
| G-TOOLS | https://geminicli.com/docs/reference/tools/ |
| C-HOOKS | https://developers.openai.com/codex/hooks (redirects to https://learn.chatgpt.com/docs/hooks) |
| C-EXEC | https://learn.chatgpt.com/docs/non-interactive-mode |
| C-REF | https://learn.chatgpt.com/docs/cli/reference |
| C-AUTH | https://learn.chatgpt.com/docs/auth |
| C-SUB | https://learn.chatgpt.com/docs/agent-configuration/subagents.md |
| C-CFG | https://learn.chatgpt.com/docs/config-file/config-reference |
| CC-HOOKS | https://code.claude.com/docs/en/hooks |
| CC-HEAD | https://code.claude.com/docs/en/headless |
| CC-CLI | https://code.claude.com/docs/en/cli-reference |
| CC-AUTH | https://code.claude.com/docs/en/authentication |
| CC-ERR | https://code.claude.com/docs/en/errors |
| CC-SESS | https://code.claude.com/docs/en/sessions |
| CC-MODEL | https://code.claude.com/docs/en/model-config |
| API-MODELS | https://platform.claude.com/docs/en/api/models-list |
| AG-HOOKS | https://antigravity.google/docs/hooks.md |
| AG-HEAD | https://antigravity.google/docs/cli/headless.md |
| AG-SUB | https://antigravity.google/docs/subagents?tab=cli |
| AG-LOCAL | Local check: `agy --help`, `agy models` and test runs on agy 1.3.1 (2026-11-30). Not a web source. |
| CU-HOOKS | https://docs.grok.com/build/agents-window/hooks (cursor.com/docs/hooks redirects here; the docs carry the Grok Build name and Cursor's file and variable names) |
| CU-3P | https://docs.grok.com/build/agents-window/reference/third-party-hooks |
| WARP-PR | https://github.com/warpdotdev/warp/pull/16558 and https://github.com/warpdotdev/warp/pull/16894 (design and implementation PRs, not docs) |
| OC-PLUG | https://opencode.ai/en/docs/plugins (V1 plugins; the `.env` protection example throws from `tool.execute.before`) |
| OC-V2 | https://opencode.ai/docs/build/plugins/server and https://opencode.ai/docs/build/plugins/migrate-v1/ |
| OC-SRC | OpenCode source at tag v1.19.6 (github.com/anomalyco/opencode, packages/opencode/src/tool/) and the `@opencode-ai/plugin` 1.19.6 type definitions, read 2026-12-15 |
| CC-LOCAL | Local check: `claude auth --help` (2026-11-30). Not a web source. |
| C-LOCAL | Local check: `codex login --help` and `codex --help` (2026-11-30). Not a web source. |
| AG-COMM | Community report, not official. UNCONFIRMED unless stated otherwise. |
| LOCAL-PROBE | Local probe 2026-11-30: smoke runs on Claude Code 2.1.327, Codex CLI 0.155.1, agy 1.5.20, Windows PowerShell 5.1 and WSL2 Ubuntu. Not a web source. |

**Notice:** Google's docs state that Gemini CLI was replaced by the Antigravity CLI on 2026-06-18 for unpaid-tier and Google One users (G-HEAD, G-REF, G-AUTH). Treat Gemini CLI as a shrinking target.

## Claude Code

### Install and sign-in check

- Check the install with `claude --version` (UNCONFIRMED flag, standard in the CLI reference: CC-CLI).
- `claude auth status` prints JSON; `--text` prints a human line. Exit code 0 means signed in, 1 means not (CC-CLI).
- JSON field `authMethod` is one of `none`, `claude.ai`, `oauth_token`, `api_key`, `api_key_helper`, `third_party` (CC-CLI).
- JSON field `loginExpiresAt` is present from v2.1.318 and is `null` otherwise (CC-CLI).
- `--text` shows `Sign-in ends: between <d1> and <d2> (<iso>)`. It is a range, and the line is absent for other credential types (CC-AUTH).
- Credential storage (names only): macOS Keychain or ~/.claude/.credentials.json. Env vars `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` (CC-AUTH).

### Sign-in command

- Sign in from an interactive session: start `claude`, then run `/login` (CC-AUTH: <https://code.claude.com/docs/en/authentication>). The error texts above name `/login` as the fix (CC-ERR: <https://code.claude.com/docs/en/errors>).
- Confirmed from local `claude auth --help`: `claude auth login [--claudeai|--console|--sso]` (CC-LOCAL).
- Opens a browser: UNCONFIRMED (the docs read do not say what `/login` opens).
- Prints a URL or code for headless or SSH use: UNCONFIRMED.
- Works without a TTY: UNCONFIRMED. `/login` runs inside the interactive session.
- Output while waiting and exit code: UNCONFIRMED.
- Non-browser route (names only): `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` (CC-AUTH).
- Sign-out: `claude auth logout` confirmed locally (CC-LOCAL). `claude auth status` is confirmed too.
- Verify afterwards with `claude auth status` (CC-CLI: <https://code.claude.com/docs/en/cli-reference>).

### Models and effort

- Set the model with `--model <alias|name>`, for example `sonnet`, `opus`, `haiku` (CC-CLI, CC-MODEL).
- Set effort with `--effort low|medium|high|xhigh|max`, or env `CLAUDE_CODE_EFFORT_LEVEL` (CC-MODEL).
- `MAX_THINKING_TOKENS` applies only to older models; newer models use adaptive thinking (CC-MODEL).
- No CLI command lists models. The `/model` picker is interactive. Admins can restrict with `availableModels` (CC-MODEL).

### Headless run

- Run: `claude -p "<prompt>"`. Piped stdin is accepted, with a 10 MB cap (CC-HEAD).
- Stream: `--output-format stream-json --verbose`, optionally `--include-partial-messages`. Events:
  - `system` with subtype `init` first (fields: `model`, `tools`, `session_id`).
  - `assistant` and `user` messages.
  - `system` with subtype `api_retry` (field `error`, for example `authentication_failed`).
  - `result` last.
  - Subagent messages carry `parent_tool_use_id` (CC-HEAD).
- `--forward-subagent-text` forwards subagent text (CC-HEAD).
- `--input-format stream-json` keeps stdin open for more user messages (CC-CLI).
- Resume: `claude -p --resume <session-id|name|transcript.jsonl path> "<prompt>"`, or `--continue`. Use `--session-id <uuid>` to pre-assign an id, `--fork-session` to branch, and `--no-session-persistence` to skip saving (CC-HEAD, CC-SESS, CC-CLI).
- Exit codes: 0 on success, non-zero on failure. SIGTERM gives 143. An auth failure is printed as the result on stdout (CC-HEAD).

### Auth and usage-limit error texts

- `Not logged in · Please run /login`
- `Login expired · Please run /login`
- `Login reached its time limit · Please run /login`
- `Failed to authenticate: OAuth session expired and could not be refreshed`
- `API Error: 401 Invalid authentication credentials`
- `Invalid API key`
- `OAuth token has expired`

Sources: CC-ERR, CC-AUTH, CC-HEAD. Usage-limit texts: UNCONFIRMED in this pass.

### Hooks

- Config file: JSON in ~/.claude/settings.json, `.claude/settings.json`, `.claude/settings.local.json`, managed policy, plugin hooks/hooks.json, and skill or subagent frontmatter (CC-HOOKS).
- Shape: event, then matcher group, then handlers. Handler types: `command`, `http`, `mcp_tool`, `prompt`, `agent` (CC-HOOKS).
- Events: SessionStart, SessionEnd, Setup, UserPromptSubmit, Stop, StopFailure, PreToolUse, PermissionRequest, PermissionDenied, PostToolUse, PostToolUseFailure, PostToolBatch, SubagentStart, SubagentStop, TaskCreated, TaskCompleted, PreCompact, PostCompact, Notification, FileChanged, WorktreeCreate, WorktreeRemove, and others (CC-HOOKS).
- Common stdin fields: `session_id`, `prompt_id`, `transcript_path`, `cwd`, `permission_mode`, `effort.level`, `hook_event_name`. Inside a subagent, also `agent_id` and `agent_type` (CC-HOOKS). The local probe of 2026-11-30 saw `agent_id` and `agent_type` on SubagentStart.
- Tool fields: `tool_name`, `tool_input`, `tool_use_id`. PostToolUse adds `tool_response` (CC-HOOKS). The local probe of 2026-11-30 also saw `scratchpad_dir` on PreToolUse and `duration_ms` on PostToolUse; the docs read does not list them. Probe `tool_input` shapes: Bash `{command, description}`, Write `{file_path, content}`, Agent `{description, prompt, subagent_type, model}`.
- Tool names for matchers: `Bash`, `PowerShell`, `Edit`, `Write`, `NotebookEdit`, `Monitor`, and MCP `mcp__<server>__<tool>`. Exact names can be joined with `|`; other strings are treated as JS regex (CC-HOOKS).
- Block: PreToolUse returns `hookSpecificOutput.permissionDecision` (for example `deny`) with `permissionDecisionReason`. Exit code 2 also blocks. Post and Stop events use top-level `decision: "block"` with `reason` (CC-HOOKS). Local probe 2026-11-30: both the JSON deny and exit 2 with stderr blocked a `Write`. No PostToolUse followed, and `claude -p` still exited 0.
- Context injection: SessionStart, SubagentStart, UserPromptSubmit, PreToolUse, PostToolUse, PostToolUseFailure, PostToolBatch, Stop, SubagentStop, and PostModelSwitch can add `additionalContext` (CC-HOOKS).
- Universal output: `continue`, `stopReason`, `systemMessage` (CC-HOOKS).
- Enable and trust: `-p` runs project hooks even in untrusted folders unless `--bare` is used. `--bare` skips all hooks, including those from `--settings`. The `disableAllHooks` setting turns hooks off (CC-HEAD, CC-HOOKS). Project hooks ran in headless `-p` with no trust step (local probe 2026-11-30).
- Hooks run in parallel. Context over 10,000 characters is saved to a file (CC-HOOKS).

### Subagents

- Frontmatter `model` and `effort` set a subagent's model. Without `model`, the subagent inherits the main model (CC-MODEL).

### Transcripts

- Location: `~/.claude/projects/<project>/<session-id>.jsonl`. `<project>` is the working directory with non-alphanumeric characters replaced by `-`. Override the root with `CLAUDE_CONFIG_DIR` (CC-SESS). The local probe of 2026-11-30 matched this layout. The file exists by PreToolUse but not yet at SessionStart. Subagent transcripts sit in a per-session subfolder, and `agent_transcript_path` exists at SubagentStop.
- Retention: 30 days by default, set by `cleanupPeriodDays` (CC-SESS).
- Format: JSONL. The docs say the entry format is internal and changes between versions (CC-HOOKS). `transcript_path` may lag memory (CC-HOOKS).

## Codex CLI

### Install and sign-in check

- `codex login status` prints the active auth mode. Exit 0 means credentials are present. The exit code for logged out is not documented (C-REF, C-AUTH).
- Tokens are refreshed automatically. No expiry time is documented (C-AUTH).
- Credential storage (names only): ~/.codex/auth.json or the OS keyring. `CODEX_API_KEY` is used by `exec` (C-AUTH, C-EXEC).
- Expired-auth error text: not documented (C-AUTH, UNCONFIRMED).

### Sign-in command

- Command: `codex login` (C-AUTH: <https://learn.chatgpt.com/docs/auth>). Confirmed locally: `--with-api-key` reads the key from stdin, `codex logout` signs out, and `codex login status` checks (C-LOCAL).
- Check afterwards with `codex login status` (C-REF: <https://learn.chatgpt.com/docs/cli/reference>).
- Opens a browser: UNCONFIRMED.
- Prints a URL or code for headless or SSH use: UNCONFIRMED.
- Works without a TTY: UNCONFIRMED.
- Output while waiting and exit code: UNCONFIRMED.
- Non-browser route (name only): `CODEX_API_KEY`, read by `exec` (C-AUTH, C-EXEC).
- Sign-out: UNCONFIRMED (`codex logout` is not stated in the docs read).

### Models and reasoning effort

- Set the model with `-m` or `--model` (C-REF).
- Inline config override: `-c key=value`, for example `-c model_reasoning_effort=high`. Advertised effort values include low, medium, high, xhigh, max, and ultra. No dedicated effort flag is documented (C-REF, C-CFG).
- Model catalog: `codex debug models` prints the raw catalog the CLI sees. `--bundled` prints only the bundled catalog (C-REF).
- Config keys: `model_catalog_json`, and `model_providers.<id>.model_catalog_url` (C-CFG).

### Headless run

- Run: `codex exec "<task>"`. Use `-` or no argument to read the prompt from stdin. Piped content is added as context (C-EXEC).
- Stdin: with stdin not redirected, `codex exec` printed "Reading additional input from stdin..." and hung. Redirect it (`</dev/null`) or pipe the prompt (local probe 2026-11-30).
- Sandbox: the probe's default was read-only with approval `never`. The patch probe passed `-s workspace-write` (local probe 2026-11-30).
- Progress goes to stderr. The final message goes to stdout. `-o <file>` writes the last message to a file. `--output-schema` constrains the output (C-EXEC).
- Stream: `--json` prints JSONL events:
  - `thread.started` (field `thread_id`), `turn.started`, `turn.completed` (field `usage`), `turn.failed`.
  - `item.started` and `item.completed`, for items such as agent message, reasoning, command execution, file change, MCP call, web search, and plan.
  - `error` (C-EXEC).
- Resume: `codex exec resume <SESSION_ID>` or `codex exec resume --last "<follow-up prompt>"`. Fork with `codex exec fork <id> [prompt]`. `--ephemeral` skips saving (C-EXEC, C-REF).
- A running session cannot take new input. The documented path is to resume after exit (C-EXEC). Live injection: UNCONFIRMED.
- Exit codes: 0 on success. A run where a hook denied a patch also exited 0 (local probe 2026-11-30). Other codes: UNCONFIRMED.

### Hooks

- Config file: hooks.json at system level (`/etc/codex/hooks.json`, or `%ProgramData%\OpenAI\Codex\hooks.json` on Windows), user level (~/.codex/hooks.json), or project level (.codex/hooks.json, trusted projects only). Inline `[hooks]` tables in config.toml also work. Managed requirements.toml can set hooks too (C-HOOKS, C-CFG).
- Handler types: `command` (with `commandWindows`, `timeout` in seconds with a 600 default, `async`, `additionalContextLimit`), and `mcp_tool`. `prompt` and `agent` are parsed but skipped (C-HOOKS, C-CFG).
- Events: SessionStart, SessionEnd, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, PreModelRequest, PostModelRequest, PreCompact, PostCompact, SubagentStart, SubagentStop, Stop, Interrupt (C-HOOKS).
- Common stdin fields: `session_id`, `transcript_path` (string or null), `cwd`, `hook_event_name`, `model`. `turn_id` on turn-scoped events. `permission_mode` on most (C-HOOKS). The local probe of 2026-11-30 saw `session_id`, `turn_id`, `transcript_path`, `cwd`, `hook_event_name`, `model` and `permission_mode`. No agent identity field appeared.
- Tool fields: `tool_name`, `tool_use_id`, `tool_input`. PostToolUse adds `tool_response` (C-HOOKS). Local probe 2026-11-30: SessionStart adds `source`, UserPromptSubmit adds `prompt`, Stop adds `stop_hook_active` and `last_assistant_message`. Bash shows `tool_name` `Bash` and `tool_input` `{command}`.
- Agent fields: SubagentStart and SubagentStop carry `agent_id` and `agent_type`. SubagentStop also carries `agent_transcript_path`. The PreToolUse payload does not list agent fields. The local probe saw none in a PreToolUse payload, but no subagent ran, so SubagentStart and SubagentStop were not observed.
- Tool names for matchers: `Bash` (also unified `exec_command`), `apply_patch` (the docs say it is also matchable as `Edit` or `Write`; that is not probed, so UNCONFIRMED. Match `apply_patch` by name. `tool_name` stays `apply_patch`), MCP `mcp__<server>__<tool>`, `update_plan`, `spawn_agent` (matches `Agent`). `write_stdin` does not rerun PreToolUse. Hosted tools such as WebSearch are not covered (C-HOOKS). Names changed across versions, so check the generated schema.
- Authoritative schema: codex-rs/hooks/schema/generated in the openai/codex repository (C-HOOKS). The `apply_patch` input is `tool_input.command`, the whole patch text, which starts with `*** Begin Patch` and has lines such as `*** Add File: <path>` (local probe 2026-11-30). Check the schema for any other fields.
- Block: PreToolUse returns `hookSpecificOutput.permissionDecision: "deny"`, or the legacy `decision: "block"`. Exit code 2 blocks and sends stderr as the reason (C-HOOKS). Exit-2 deny on Codex: UNCONFIRMED, not probed. PostToolUse block only replaces the result with feedback; side effects remain (C-HOOKS). Local probe 2026-11-30: a JSON `permissionDecision: "deny"` on `apply_patch` stopped the file from being created. PostToolUse did not fire for it, and `codex exec` exited 0. Codex logged "Command blocked by PreToolUse hook" with the reason, and it printed the blocked patch text to stderr.
- Context injection: SessionStart, SubagentStart, PreToolUse, PostToolUse, and UserPromptSubmit can add `additionalContext`. Stop cannot. A Stop with `decision: "block"` and `reason` becomes a new user-style prompt (C-HOOKS).
- Output over about 2,500 tokens is saved to a file with a preview. Raise the limit with `additionalContextLimit` (C-HOOKS).
- Enable and trust: hooks are on by default. `[features] hooks = false` disables them (`codex_hooks` is a deprecated alias). Non-managed hooks must be reviewed and trusted with `/hooks`. Trust is bound to the hook hash. `--dangerously-bypass-hook-trust` skips trust for one run (C-HOOKS, C-CFG). Local probe 2026-11-30: without trust, project hooks did not fire at all, not even SessionStart, and the run exited 0. The probe did not separate untrusted hooks from an untrusted project. With `--dangerously-bypass-hook-trust`, project hooks fired in a headless `codex exec` run: SessionStart, UserPromptSubmit, PreToolUse, PostToolUse and Stop. Managed hooks are trusted automatically (C-CFG, UNCONFIRMED in this pass).
- Matching hooks run concurrently (C-HOOKS).

### Subagents

- Definitions are TOML files in ~/.codex/agents/ or .codex/agents/. Fields: `name`, `description`, `developer_instructions`, and optional `model` and `model_reasoning_effort` (C-SUB).
- `agents.enabled` defaults to true (C-SUB).
- Model precedence: agent file, then explicit spawn value, then `[agents].default_subagent_model` and `default_subagent_reasoning_effort`, then the parent (C-SUB).
- Sandbox, approval, provider, and MCP settings are inherited and cannot be overridden (C-SUB).

### Transcripts

- `transcript_path` is passed to hooks, as a string or null (C-HOOKS). At SessionStart it pointed to a rollout file (local probe 2026-11-30).
- `history.persistence` writes `history.jsonl` (C-CFG). Format: JSONL.
- Rollout files: `~/.codex/sessions/YYYY/MM/DD/rollout-<ISO timestamp>-<uuid>.jsonl`. The file exists at SessionStart (local probe 2026-11-30). The line format was not read.
- Subagent transcript: `agent_transcript_path` on SubagentStop (C-HOOKS).

### Sandbox and nativ's data folder

- Codex's sandbox can make nativ's data folder read-only. A nativ command run from a Codex shell then cannot write its state, and nativ prints a plain message instead of an error dump.
- So Codex agents use the nativ MCP tools (for example `nativ_task_complete`). They run outside the sandbox. The project must be trusted for that.
- Commands that do not write nativ's data folder, such as git, run inside the sandbox as before.

## Gemini CLI

### Install and sign-in check

- Sign-in status command: none documented (G-AUTH, UNCONFIRMED).
- Expiry time: not documented (UNCONFIRMED).
- Credentials are cached locally, path unspecified (G-AUTH).
- Env vars: `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`. A .gemini/.env file is also read (G-AUTH).
- Probe sign-in by running a trivial headless call and reading the exit code (see below).
- Expired-auth error text: not documented (G-AUTH).

### Sign-in command

- Command: UNCONFIRMED. G-AUTH (<https://geminicli.com/docs/get-started/authentication/>) is the page for sign-in, and the docs read do not name a command or the first-run prompts.
- Opens a browser: UNCONFIRMED.
- Prints a URL or code for headless or SSH use: UNCONFIRMED.
- Works without a TTY: UNCONFIRMED.
- Output while waiting and exit code: UNCONFIRMED.
- Non-browser route (names only): `GEMINI_API_KEY` or `GOOGLE_API_KEY` (G-AUTH).
- Sign-out: UNCONFIRMED.
- Gemini CLI is being replaced by Antigravity CLI for some users (see the notice at the top).

### Models and thinking

- Set the model with `-m` or `--model`. Default is `auto`. Aliases: `auto`, `pro`, `flash`, `flash-lite` (G-REF).
- Thinking is set in settings: `modelConfigs` maps to `generateContentConfig.thinkingConfig.{thinkingBudget, includeThoughts}`. No CLI flag is documented. `thinkingLevel` is not confirmed (G-GEN, UNCONFIRMED).
- No CLI command lists models (G-REF).

### Headless run

- Run: `gemini -p "<prompt>"`. Piped stdin is appended to the prompt (G-REF).
- Output: `-o json` prints one object `{response, stats, error}`. `-o stream-json` prints JSONL events: `init`, `message`, `tool_use`, `tool_result`, `error`, `result`. Field schemas for the events are not on the docs page (G-HEAD).
- Exit codes: 0 success, 1 error or API failure, 42 input error, 53 turn limit (G-HEAD).
- Resume: `--resume latest`, `--resume <index>`, or `--resume <uuid>`. `--list-sessions` lists them (G-REF, G-SESS). Combining resume with `-p` for a follow-up: UNCONFIRMED.
- Extra message to a running session: not documented (UNCONFIRMED). Use a hook's `additionalContext` instead.

### Hooks

- Config file: settings.json with a `hooks` object. Precedence: project .gemini/settings.json, then user ~/.gemini/settings.json, then system `/etc/gemini-cli/settings.json`, then extensions (G-HOOKS-OV).
- Entry shape: `{matcher, sequential, hooks: [{type: "command", command, name, timeout, description}]}`. `timeout` is in milliseconds, default 60000 (G-HOOKS).
- Events: BeforeTool, AfterTool, BeforeAgent, AfterAgent, BeforeModel, BeforeToolSelection, AfterModel, SessionStart, SessionEnd, Notification, PreCompress (G-HOOKS).
- Common stdin fields: `session_id`, `transcript_path`, `cwd`, `hook_event_name`, `timestamp` (G-HOOKS).
- Env vars: `GEMINI_SESSION_ID`, `GEMINI_PROJECT_DIR`, `GEMINI_CWD`. `CLAUDE_PROJECT_DIR` is an alias (G-HOOKS-OV).
- Tool fields: BeforeTool has `tool_name`, `tool_input`, `mcp_context`, `original_request_name`. AfterTool adds `tool_response` with `llmContent`, `returnDisplay`, `error` (G-HOOKS).
- Tool names for matchers: `run_shell_command`, `write_file`, `replace`, `read_file`, `read_many_files`, `glob`, `grep_search`, `list_directory`, `web_fetch`, `google_web_search`. MCP tools are `mcp_<server>_<tool>`. Matchers are regex (G-TOOLS, G-HOOKS).
- Block: BeforeTool returns `decision: "deny"` (alias `block`) with `reason`, or exits 2 with the reason on stderr. Other exit codes are warnings (G-HOOKS).
- AfterTool can hide the result (G-HOOKS).
- Context injection: AfterTool (appended to the tool result), BeforeAgent (appended to the prompt for that turn only), and SessionStart (first history turn), via `hookSpecificOutput.additionalContext` (G-HOOKS). BeforeTool is not listed as a context path.
- Output when exit 0: JSON with `decision`, `reason`, `continue`, `stopReason`, `systemMessage`, `suppressOutput`, and `hookSpecificOutput`. `hookSpecificOutput` can carry `tool_input`, `additionalContext`, `tailToolCallRequest` (G-HOOKS).
- Enable and trust: no enable flag is documented (UNCONFIRMED). The `/hooks enable-all`, `/hooks disable-all`, and `/hooks enable <name>` commands toggle hooks. Project hooks are fingerprinted. A changed name or command counts as a new untrusted hook and is warned before it runs (G-HOOKS-OV).
- Hooks needing enablement in headless runs: UNCONFIRMED.

### Subagents

- Definitions are Markdown with YAML frontmatter in `.gemini/agents/*.md` or `~/.gemini/agents/*.md`. Enabled by default. Set `experimental.enableAgents: false` to disable (G-SUB).
- Frontmatter `model` defaults to `inherit`, which uses the main session model. Override per agent with `agents.overrides.<name>.modelConfig.model` in settings (G-SUB).
- Subagent identity in hook payloads: not documented (UNCONFIRMED). The policy engine has a `subagent` property (G-SUB).

### Transcripts

- Location: `~/.gemini/tmp/<project_hash>/chats/` (G-SESS). `transcript_path` is also passed to hooks (G-HOOKS).
- File format: not stated (UNCONFIRMED). Contents include prompts, responses, tool I/O, token usage, and reasoning summaries.

## Antigravity CLI

The Antigravity CLI (`agy`) is its own provider family, `antigravity`. One sign-in serves the Gemini,
Claude and GPT-OSS model families (AG-LOCAL). Google's docs say it replaced Gemini CLI on 2026-06-18
for unpaid-tier and Google One users (G-HEAD, G-REF, G-AUTH). nativ has an `antigravity-cli` adapter.

### Install and version

- The local version was 1.3.1 (AG-LOCAL). The hook probe of 2026-11-30 ran agy 1.5.20 (local probe 2026-11-30), so notes from the two versions may differ. The version flag is UNCONFIRMED.
- Subcommands from `agy --help`: agent(s), changelog, install, mcp, mic-serve, models, plugin(s),
  remote-control, update (AG-LOCAL).

### Sign-in command

- Confirmed: agy 1.3.1 has no login subcommand; sign-in happens on first run (AG-LOCAL).
- Browser OAuth is the sign-in type named in the Antigravity access section below. Opens a browser: UNCONFIRMED in the primary docs.
- Prints a URL or code for headless or SSH use: UNCONFIRMED.
- Works without a TTY: UNCONFIRMED.
- Output while waiting and exit code: UNCONFIRMED.
- Sign-out: UNCONFIRMED. The candidate is `/logout` inside the CLI.
- Non-browser routes are in the Antigravity access section below (UNCONFIRMED in the primary docs).

### Models and effort

- Set the model with `--model <id>` (AG-LOCAL).
- Set effort with `--effort low|medium|high|xhigh|max` (AG-LOCAL). Effort is part of the model id, as a
  suffix on a variant. How `--effort` and the suffix interact is UNCONFIRMED.
- `agy models` prints one model per line as `<id><TAB><label>`, after a "Fetching available models..."
  line (AG-LOCAL). Split on the tab and skip the header line. Whether the list depends on the signed-in
  account is UNCONFIRMED.
- Model families seen: Gemini, Claude and GPT-OSS (AG-LOCAL). Do not hardcode model ids.

### Headless run

- Print mode: `-p` / `--print` (AG-LOCAL). Confirmed on agy 1.3.1: `-p` takes the next argument as the
  prompt and does not read stdin, so `agy -p --output-format json` sends the flag as the prompt (AG-LOCAL).
- Confirmed working form for any prompt length: `agy --output-format stream-json --input-format
  stream-json`, one stdin line `{"event":"user","message":{"content":"<prompt>"}}`, then close stdin
  (AG-LOCAL). The nativ adapter uses this form and reads the nested `result` of the last `result` event.
- Contradicted by the local probe of 2026-11-30 (agy 1.5.20): `--input-format stream-json` together with a prompt after `-p` exits 2 with "reads prompts from stdin, so a prompt given on the command line would be ignored". For a prompt on the command line, use `agy -p "<prompt>" --output-format stream-json` without `--input-format`.
- Headless permissions (local probe 2026-11-30): without hooks, `run_command` is auto-denied with a "headless mode cannot prompt" message. The run exits 0 and nothing runs. `--mode accept-edits` did not cover commands, and `--settings` permission allow did not help. See the PreToolUse answers below for the `auto_approve` lever.
- Output: `--output-format text|json|stream-json` (AG-LOCAL). `stream-json` is NDJSON, one object per
  line, with an `event` field (AG-HEAD):
  - `init` (fields `cwd`, `tools`, `permission_mode`, `model`, `agent`).
  - `step_update` (fields `conversation_id`, `step_index`, `state`, `step_type`, `text_delta`,
    `tool_name`, `usage`, `tool_info`, `subagent_info`).
  - `result` last (fields `status`, `error`, `response`, `structured_output`, `num_turns`, `usage`,
    `duration_seconds`). `status` is one of SUCCESS, ERROR, CANCELED, INTERRUPTED, INVALID, WAITING,
    RUNNING.
- Input: `--input-format stream-json`, which needs stream-json output (AG-LOCAL). Send one line per
  turn: `{"event":"user","message":{"content":"..."}}`. Closing stdin ends the run with exit 0 (AG-HEAD).
  Sending a message while a turn runs is UNCONFIRMED.
- Resume: `--conversation <id>`, with the id from `conversation_id`. Pass it explicitly, because `-p` can
  silently continue the prior conversation (AG-HEAD). `--continue` exists (AG-LOCAL); which conversation
  it picks is UNCONFIRMED.
- Known bug: `-p` dropped stdout with non-TTY stdin, fixed in 1.1.1 (AG-COMM).
- Exit 0 for success and for runs where a hook denied a tool call. Exit 2 for a usage error (local probe 2026-11-30, agy 1.5.20). Other codes: UNCONFIRMED.
- Other flags in `--help`: `--agent`, `--mode accept-edits|plan`, `--dangerously-skip-permissions`,
  `--sandbox`, `--json-schema`, `--print-timeout`, `--add-dir`, `--project`, `--new-project`
  (AG-LOCAL).

### Hooks

- Files: `<project>/.agents/hooks.json` (workspace), ~/.gemini/config/hooks.json (global), and
  `<ws>/.agents/plugins/<name>/hooks.json` (plugins) (AG-HOOKS). The `hooks` key in
  ~/.gemini/antigravity-cli/settings.json is not loaded (AG-HOOKS). `/hooks` lists the loaded hooks. Project hooks loaded in headless `-p` runs with no trust or enable step (local probe 2026-11-30).
- Shape: a hook name maps to `{ enabled?, <Event>: ... }`. PreToolUse and PostToolUse take a list of
  `{matcher, hooks: [{type: "command", command, timeout}]}`. SessionStart, PreInvocation,
  PostInvocation and Stop take a list of `{type: "command", command, timeout}`. Timeout is in seconds,
  default 30 (AG-HOOKS).
- Matcher: a regex on the tool name (AG-HOOKS). The matcher `.*` matched `run_command` and `write_file` in the local probe (2026-11-30). Absolute command paths are advised by community
  reports, UNCONFIRMED officially (AG-COMM).
- Events: SessionStart, PreToolUse, PostToolUse, PreInvocation (before each model call), PostInvocation,
  Stop (AG-HOOKS). The local probe of 2026-11-30 saw all six fire in a headless run: SessionStart, PreInvocation, PreToolUse, PostToolUse, PostInvocation and Stop.
- Common stdin fields, camelCase: `conversationId`, `workspacePaths`, `transcriptPath`,
  `artifactDirectoryPath`, `modelName`, `lastUserInput` (AG-HOOKS). The probe also saw `cwd` and `hookEventName`, which the docs read did not list (local probe 2026-11-30).
- Event fields:
  - PreToolUse and PostToolUse add `toolCall` (`name`, `args`) and `stepIdx`. PostToolUse adds `error`.
  - PreInvocation and PostInvocation add `invocationNum` and `initialNumSteps`.
  - Stop adds `executionNum`, `terminationReason`, `error`, `fullyIdle` and `continuationActive` (the last seen in the local probe 2026-11-30).
  - No agent-identity field. Whether sub-agent calls fire hooks is UNCONFIRMED (AG-HOOKS).
- Answers, written to stdout as JSON:
  - PreToolUse: `decision` is one of `allow`, `auto_approve`, `deny`, `ask`, `force_ask`,
    `deny_unless_prior_grant`. Optional `reason`, `overwrite`, `permissionOverrides`. `deny` is a hard
    block (AG-HOOKS). Local probe 2026-11-30: stdout `{"decision":"deny","reason":...}` blocked `write_file`, and exit 2 with stderr also blocked it. Both runs exited 0 with `result.status` SUCCESS, and no PostToolUse followed the denied call. In headless runs, `{"decision":"auto_approve"}` unblocked `run_command` and `write_file`.
  - PostToolUse: `{}`. It cannot block (AG-HOOKS).
  - SessionStart: `{injectSteps?}`.
  - PreInvocation and PostInvocation: `{injectSteps?, terminationBehavior?}`, where
    `terminationBehavior` can be `"terminate"`.
  - Stop: `{decision: "continue", reason?}` re-enters the loop, with `reason` as a system message.
  - `injectSteps` items (AG-HOOKS). Only SessionStart, PreInvocation and PostInvocation accept them.
    - `{"systemMessage": {"systemMessage": "<text>", "metadata"?: {...}}}`
    - `{"userMessage": "<text>"}`, where the value is a plain string.
    - `{"errorMessage": {"userMessage": "<text>"}}`. Shown without sending it to the model. It
      marks the turn errored and stops only with `"terminationBehavior": "terminate"`.
    - `ephemeralMessage` (string) is deprecated in favour of `systemMessage`.
    Injected steps stay in history (AG-HOOKS).
- Tool names for matchers, partial list: `view_file`, `write_file`, `replace_file_content`,
  `multi_replace_file_content`, `list_dir`, `find_by_name`, `grep_search`, `search_web`,
  `read_url_content`, `run_command` (fields `CommandLine`; `Cwd` was not seen in the local probe of 2026-11-30; `WaitMsBeforeAsync` and `toolSummary` were), `manage_task`, `schedule`,
  `invoke_subagent`, `define_subagent`, `send_message`, `manage_subagents`, `ask_question` (AG-HOOKS).
  The probe (local, 2026-11-30) contradicted `write_to_file`: the file-write tool is `write_file`, with args `Path`, `Content` and `Overwrite`. The path argument names for other file tools, such as `replace_file_content`, are UNCONFIRMED.

### Sub-agents

- Definitions are Markdown with YAML frontmatter in `.agents/agents/<name>.md`, or in the global or
  plugin locations (AG-SUB). Frontmatter keys: `name`, `description`, `tools`, `mainAgent`, `subagent`,
  `model`, `commandExecutionPolicy`, `mcpServers`, `skills`, `plugins` (AG-SUB).
- `model` takes `inherit` (the default), `flash` or `pro`. These are tiers, not model ids (AG-SUB).
  nativ uses `inherit`.

### Transcripts

- The hook payload gives `transcriptPath` (AG-HOOKS). The local probe of 2026-11-30 found
  `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript_full.jsonl`, present
  at SessionStart, with a sibling `transcript.jsonl` and `chunks/` (local probe 2026-11-30). Its lines
  have `step_index`, `source`, `type`, `status`, `created_at` and `content` or `error`. Model lines add
  `model`, `input_tokens`, `cache_read_tokens`, `output_tokens`, `thinking` and `tool_calls`. Community
  reports also name a conversations database and cache/last_conversations.json (AG-COMM). Do not
  hardcode these paths.

### Project config

- User settings file ~/.gemini/antigravity-cli/settings.json holds `model`, `modelProvider`,
  `permissions`, `trustedWorkspaces` and `queuedMessages` (research pass, UNCONFIRMED in the primary docs).
- MCP config: `<ws>/.agents/mcp_config.json` (research pass, UNCONFIRMED in the primary docs).
- Instructions file: AGENTS.md, with GEMINI.md as the legacy name (UNCONFIRMED in the primary docs).

### Planned uses in nativ

These are planned uses. None is shipped.

- Scope check: a `PreToolUse` hook in `<project>/.agents/hooks.json` with matcher
  `write_file|replace_file_content|multi_replace_file_content|run_command`. Return
  `{"decision":"deny","reason":...}` for out-of-scope calls (deny and exit 2 both blocked a write in the
  local probe, 2026-11-30). In headless runs, in-scope calls also need `{"decision":"auto_approve"}`,
  because otherwise `run_command` and `write_file` are auto-denied. Shell writes through `run_command`
  need a pattern check or a post-run git diff.
- Activity log: `PostToolUse` with a matcher that covers all tools. The research used `*`. The probe used
  `.*`, which matched `run_command` and `write_file` (local probe 2026-11-30). Whether it covers every
  tool is not tested. Headless runs can also parse `step_update`.
- Session briefing: `SessionStart` returns `injectSteps` with a `systemMessage`.
- Inbox: `PreInvocation` returns `injectSteps` only when there are new messages. `Stop` with `continue`
  handles late messages. Headless: the next stream-json `user` line between turns.
- Install: merge a uniquely named hook key into .agents/hooks.json, using an absolute command path.
- Sub-agents: `model: inherit`. Map `conversationId` to the nativ task at session start, because the
  payloads carry no agent identity.
- Models: parse `agy models`. The nativ effort setting maps to the id suffix where a variant exists.

## Cursor

Facts gathered 2026-12-15. No local probe: Cursor was not installed on the machine used.

### Hooks

<!-- nativ-check-ignore-start -->
- Files: `<project>/.cursor/hooks.json` and `~/.cursor/hooks.json`; enterprise, team and plugin hooks also apply (CU-HOOKS).
- Shape: `{ "version": 1, "hooks": { "<event>": [{ "command", "matcher"?, "timeout"?, "failClosed"? }] } }`. Entries are flat, with no matcher groups (CU-HOOKS). Timeout unit: seconds, UNCONFIRMED (the example uses 30).
- Events nativ uses: `sessionStart`, `preToolUse`, `beforeReadFile`, `postToolUse`, `subagentStart`, `subagentStop` (CU-HOOKS). `sessionStart` is fire-and-forget (CU-HOOKS).
- Matcher: a regex. For tool events it is tested against the tool type: `Shell`, `Read`, `Write`, `Grep`, `Delete`, `Task`, `MCP:<tool_name>`; the list is not exhaustive (CU-HOOKS).
- Input: `conversation_id`, `generation_id`, `hook_event_name`, `workspace_roots`, `cursor_version` on every event; `tool_name`, `tool_input`, `cwd` on tool events; `file_path` on `beforeReadFile`; `tool_output` (a JSON string) on `postToolUse` (CU-HOOKS). The `tool_input` keys of `Write`, `Read` and `Delete` are not documented, UNCONFIRMED; nativ reads `file_path`, `path`, `target_file`, `filePath` or `file`. `tool_input` is an object in the `preToolUse` example and a JSON string for MCP hooks (CU-HOOKS); nativ accepts both.
- Output: `{"permission": "allow" | "deny" | "ask", "user_message", "agent_message"}`. `ask` is accepted but not enforced on `preToolUse` (CU-HOOKS), so nativ sends a deny with the reason. `additional_context` on `sessionStart` and `postToolUse` (CU-HOOKS).
- Exit codes: 0 uses the JSON, 2 blocks, others fail open unless `failClosed` (CU-HOOKS). A permission hook whose output is malformed JSON blocks (CU-HOOKS), so nativ always prints a JSON answer.
- Environment: `CURSOR_PROJECT_DIR`, `CURSOR_VERSION`, and `CLAUDE_PROJECT_DIR` as an alias (CU-HOOKS).
- Claude Code hooks: Cursor loads the hooks in `.claude/settings.local.json`, `.claude/settings.json` and `~/.claude/settings.json` when Settings → Agents → Third-Party Imports is on, the default (CU-3P). Events map (`PreToolUse` → `preToolUse`, `UserPromptSubmit` → `beforeSubmitPrompt`, ...) and tools map (`Bash` → `Shell`, `Edit` → `Write`); `permissionDecision` maps to `permission` and exit code 2 blocks (CU-3P). The payload shape those hooks receive is not documented, UNCONFIRMED; nativ detects Cursor's shape by its fields. Loading of Claude Code plugin hooks is not documented.
- Warp: Warp's agent reads the project `.cursor/hooks.json` in its hooks phase 1, for `warp agent run` (WARP-PR). A batched read or edit fires one event per file, and one deny blocks the call (WARP-PR). The feature was behind a flag in November 2026, UNCONFIRMED whether it is on now.
<!-- nativ-check-ignore-end -->

## OpenCode

Facts gathered 2026-12-15 from the source and type definitions (OC-SRC). No local probe: OpenCode was not installed on the machine used. npm `latest` was 1.19.6.

### Hooks

<!-- nativ-check-ignore-start -->
- No hook config file. Plugins are JS or TS files in `.opencode/plugins/` (project) or `~/.config/opencode/plugins/`, or packages listed under `plugin` in `opencode.json` (OC-PLUG).
- A V1 plugin is `async ({ project, client, $, directory, worktree }) => Hooks` (OC-SRC). Hooks nativ uses: `"tool.execute.before"(input: { tool, sessionID, callID }, output: { args })` and `"tool.execute.after"(input: { tool, sessionID, callID, args }, output: { title, output, metadata })` (OC-SRC).
- Blocking: throwing from `tool.execute.before` stops the call (OC-PLUG example). A bot reply on issue #52837 said V1 swallowed hook errors; the docs and a reported 1.18.25 test say otherwise. UNCONFIRMED by a local run.
- `permission.ask` is declared in the 1.x types but is not called (issue #7006). V2 uses `ctx.permission.hook("evaluate", ...)` (OC-V2).
- V2 plugins (`ctx.tool.hook("execute.before", ...)`, config key `plugins`) are a separate API; V1 plugins do not run in V2 (OC-V2). nativ writes a V1 plugin.
- Built-in tool ids and argument keys at 1.19.6 (OC-SRC): `bash` {`command`, `workdir`} (the shell keeps the id `bash` until 2.0); `edit` {`filePath`, `oldString`, `newString`}; `write` {`filePath`, `content`}; `apply_patch` {`patchText`} with `*** Add File:`, `*** Update File:`, `*** Delete File:` and `*** Move to:` lines; `read` {`filePath`}; `glob` {`pattern`, `path`}; `grep` {`pattern`, `path`, `include`}; `task` {`subagent_type`, ...}; `webfetch` {`url`}; `websearch` {`query`}.
- MCP tool names: `<server>_<tool>`, UNCONFIRMED; nativ maps `nativ_nativ_*` to its own MCP names.
- Orientation: OpenCode reads `AGENTS.md`, so nativ adds no session-start hook.
<!-- nativ-check-ignore-end -->

## Claude API

- Model list: `GET https://api.anthropic.com/v1/models` with the `anthropic-version` header and an API key (API-MODELS). The exact key header is UNCONFIRMED in this pass.
- Needs an API key. Subscription OAuth sign-in is not expected to work (inference, UNCONFIRMED).
- Each model returns `id`, `display_name`, `lifecycle`, `line`, `max_input_tokens`, `capabilities.effort.{low, medium, high, xhigh, max}`, and `capabilities.thinking` (API-MODELS).
- Auth errors: `API Error: 401 Invalid authentication credentials` and `Invalid API key` (CC-ERR).

## OpenAI API

- Model list: `GET /v1/models` (UNCONFIRMED; the redirect was not followed in this pass).
- Codex-specific model catalog: see the Codex CLI section (`codex debug models`).
- Codex `exec` reads `CODEX_API_KEY` (C-AUTH).

## Gemini API

- Model list: `models.list`, documented at https://aistudio.google.com/api-reference/models (UNCONFIRMED; the page was not read in this pass).
- Keys: `GEMINI_API_KEY` or `GOOGLE_API_KEY`, read by the CLI (G-AUTH).

## How to get access

### Claude access

- Sign in with `claude` then `/login`, or set `ANTHROPIC_API_KEY` for API-key use (CC-AUTH).
- Check with `claude auth status`.

### OpenAI access

- Sign in with `codex login`, or set `CODEX_API_KEY` for `exec` (C-AUTH).
- Check with `codex login status`.

### Gemini access

- nativ supports Gemini CLI for paid users, and the Gemini API key route for everyone. Owner decision.
- Gemini CLI sign-in: follow G-AUTH. Set `GEMINI_API_KEY` for the API key route.
- Antigravity CLI replaced Gemini CLI for free-tier and Google One users on 2026-06-18 (G-HEAD, G-REF, G-AUTH). nativ has it as its own route, `antigravity-cli`, see Antigravity access below.

## Antigravity access

- Browser OAuth sign-in. The token is kept in the OS keyring (UNCONFIRMED in the primary docs).
- Gemini API key: set `"modelProvider":"gemini"` in ~/.gemini/antigravity-cli/settings.json and set
  the `GEMINI_API_KEY` environment variable (UNCONFIRMED in the primary docs). Keep the key out of the
  repository.
- Application default credentials (ADC): set AGY_ADC_AUTH=true (UNCONFIRMED in the primary docs).
- Check: there is no documented status command, exit code or expiry field. An unauthenticated headless
  run fails with an "authentication required" error (UNCONFIRMED in the primary docs).
- Probe ideas, to verify before use: `agy models` may list models only when signed in, or a short
  `-p` run with `--output-format json` (UNCONFIRMED).
- Antigravity is a separate provider from the Gemini CLI and Gemini API routes above. One sign-in
  serves the Gemini, Claude and GPT-OSS model families (AG-LOCAL).

## Implications for nativ

### Inbox events (extra context to a running agent)

- Claude Code: `PostToolUse` or `PreToolUse` returns `hookSpecificOutput.additionalContext`. `UserPromptSubmit` covers the next turn. `Stop` with `decision: "block"` and `reason` keeps the agent going (CC-HOOKS).
- Codex: `PostToolUse` or `PreToolUse` returns `hookSpecificOutput.additionalContext`. Cap it with `additionalContextLimit` (default about 2,500 tokens). At a turn boundary use `UserPromptSubmit`, or `Stop` with `decision: "block"` and `reason` (C-HOOKS).
- Gemini CLI: `AfterTool` returns `hookSpecificOutput.additionalContext`, appended to the tool result. `BeforeAgent` appends to the prompt for that turn only (G-HOOKS).

### Scope check (block out-of-scope writes)

- Claude Code: `PreToolUse` with matcher `Edit|Write|NotebookEdit|Bash`. Read `tool_input.file_path`. Deny with `permissionDecision` or exit 2. Both blocked a write in the local probe of 2026-11-30, and `claude -p` still exited 0. Use `agent_id` and `agent_type` to identify workers (CC-HOOKS; `SubagentStart` carried them in the probe).
- Codex CLI: `PreToolUse` with matcher `apply_patch|Bash`. The patch text is `tool_input.command` (local probe 2026-11-30), so parse the paths out of it. Matching `Edit` or `Write` against `apply_patch` is UNCONFIRMED (not probed). Project hooks need `/hooks` trust or `--dangerously-bypass-hook-trust` (local probe 2026-11-30). The PreToolUse payload had no agent identity field in the probe, so map by `session_id` (UNCONFIRMED; not probed) (C-HOOKS).
- Gemini CLI: `BeforeTool` with matcher `write_file|replace|run_shell_command`. Deny with `decision: "deny"` or exit 2. Subagent identity is not in the payload (G-HOOKS, G-SUB).

### Activity events

- Claude Code: `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Stop` (CC-HOOKS).
- Codex CLI: `PostToolUse`, `SubagentStart`, `SubagentStop`, `Stop`, `UserPromptSubmit`. Use `async: true` for non-blocking logging (C-HOOKS).
- Gemini CLI: `AfterTool`, `AfterAgent`, `SessionEnd` (G-HOOKS).

### Gotchas

- Never pass `--bare` to Claude Code when hooks matter. It silently disables all hooks (CC-HEAD).
- Codex hooks need user trust. Headless runs need `--dangerously-bypass-hook-trust` or a pre-trusted hash. Managed requirements.toml hooks are trusted automatically (C-HOOKS, C-CFG). Without trust, a headless probe ran no project hook at all (local probe 2026-11-30).
- Codex `apply_patch` paths must be parsed from `tool_input.command`, the patch text. Do not assume a `file_path` field (C-HOOKS; local probe 2026-11-30). Codex prints the blocked patch text to stderr, so never forward raw Codex stderr (local probe 2026-11-30).
- Do not hardcode transcript paths. Use `transcript_path` from the hook payload. Claude's JSONL entry format is unstable. Gemini's format is UNCONFIRMED. Codex's rollout layout was confirmed by probe (local probe 2026-11-30), but its line format was not read (CC-HOOKS, G-HOOKS, C-HOOKS).
- Prefer each CLI's streaming JSON (`--output-format stream-json`, `--json`) for activity views (CC-HEAD, C-EXEC).
- Gemini CLI may be replaced by Antigravity CLI for some users. Keep the provider adapter separate so it can be added later (G-HEAD).

### Auth and model discovery

- Claude Code: `claude auth status` (JSON, exit code, `loginExpiresAt`). It is the only CLI with a documented expiry (CC-CLI, CC-AUTH).
- Codex CLI: `codex login status` exit code. Logged-out code not documented (C-REF).
- Gemini CLI: no status command. Probe with a trivial headless call. Exit codes 1 and 42 are documented (G-HEAD).
- Model discovery: Claude via `GET /v1/models` (API key). Codex via `codex debug models`. Gemini: API `models.list` is UNCONFIRMED (API-MODELS, C-REF, G-REF).

## System credential store

nativ can keep one provider secret per provider in the operating system's credential store. Facts come from the research pass of 2026-11-30. Items marked UNCONFIRMED were not backed by a vendor page or a local run, and each needs a test on that OS before release. The store module, `src/core/credential-store.ts`, is shipped: nativ reads its entries, and `nativ models --disconnect` removes them. Studio saves an entry through `POST /api/pipeline/providers/key`, and only after the provider accepts the key. See [Providers](reference.md#providers). Items tagged "local probe 2026-11-30" were run on that date, on Windows 11 and WSL2 Ubuntu.

Naming, the same on all three systems:

- Service: `nativ`.
- Account: the provider id, one of `claude-api`, `openai-api` or `gemini-api`. Examples below use `<provider>`.
- Windows target name: `nativ:<provider>` (the go-keyring convention, https://raw.githubusercontent.com/zalando/go-keyring/master/keyring_windows.go).
- The provider id is checked against `^[a-z0-9._-]{1,64}$` before it reaches any command.

Common rule: the secret goes to the child process on stdin and is never in its arguments. The adapter returns only the fixed tokens `ok`, `not_found` or `unavailable`. Error text never includes the secret, and the adapter does not forward raw stdout or stderr from the store.

### Windows

Calls `CredReadW`, `CredWriteW`, `CredDeleteW` and `CredFree` from Advapi32.dll through PowerShell `Add-Type` P/Invoke (https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credreadw). Generic credential type `CRED_TYPE_GENERIC` (1), persisted with `CRED_PERSIST_LOCAL_MACHINE` (2), both UNCONFIRMED until tested. The secret blob is limited to 2560 bytes (UNCONFIRMED against the wincred docs, from the go-keyring reference). The service part is limited to under 512 bytes (go-keyring rejects longer values).

Host: Windows PowerShell 5.1 (`powershell.exe`, which ships with Windows). pwsh 7 was not installed on the test machine, so it was not measured. The credential API on pwsh 7 is UNCONFIRMED.

Command shape for every operation:

```
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand <base64 of the UTF-16LE script>
```

The script is a constant. The exact script text is not final. A round trip through nativ's module on the local probe (2026-11-30) worked with this design. Each step notes what the probe saw.

- Save: the script reads the secret with `[Console]::In.ReadToEnd()` and calls `CredWriteW` with target `nativ:<provider>`. `ReadToEnd` keeps a trailing newline: input `abc` plus LF gave length 4, and `abc` alone gave 3 (local probe 2026-11-30). So the sender must not add one after the secret.
- Read: the script calls `CredReadW` and writes the blob to stdout. The round trip returned the exact stored value (local probe 2026-11-30).
- Presence: the script calls `CredReadW`, then `CredFree`, and prints `1` or `0`. It never touches the blob, so the value is never printed. The probe saw false, then true, around a save (local probe 2026-11-30).
- Delete: the script calls `CredDeleteW` and prints `OK` or `NOTFOUND`. `CredDeleteW` on a missing target returned 1168, `ERROR_NOT_FOUND` (local probe 2026-11-30). A second delete of a removed target returned false in the module round trip.
- `-ExecutionPolicy Bypass` is set explicitly. The policy does not block `-EncodedCommand`: with `Restricted`, an encoded script still ran (local probe 2026-11-30). `-Command` is UNCONFIRMED.

Not found and store unavailable:

- Not found: `CredReadW` fails with `ERROR_NOT_FOUND` (1168, confirmed by the local probe of 2026-11-30 and named on the wincred page). The script prints `NOTFOUND`.
- Store unavailable: `ERROR_NO_SUCH_LOGON_SESSION` (1312; UNCONFIRMED number) means no credential set for the logon session, as in a network logon. Any other API failure prints `UNAVAILABLE` and the Win32 code only, never exception text.
- Constrained language mode blocks `Add-Type` of C#. A simulated in-session change (not Group Policy) failed with `CannotDefineNewType` (local probe 2026-11-30). Treat it as unavailable. The Group Policy route is UNCONFIRMED.
- A failure to start `powershell.exe` is unavailable (design, UNCONFIRMED).

Latency, measured locally on Windows 11 with Windows PowerShell 5.1 on 2026-11-30:

- `-Command "exit 0"` alone: 266-343 ms warm, 1145 ms cold.
- The same plus `Add-Type` of one small C# class: 538 ms warm, 1089 ms cold.
- So a store call costs about 0.5 s warm and about 1.1 s cold. The full script cost is not measured on its own. A round trip through nativ's module (save, read, presence, delete) took 0.53-0.73 s per call warm and 1.9 s for the first call (local probe 2026-11-30).

Why not the other Windows routes:

- `cmdkey` takes the password in its arguments and cannot read it back. Its help (local probe 2026-11-30) shows `/pass:password`, and `/list` shows targets only. It is not used.
- `PasswordVault` (WinRT) loads in 5.1 with `[Windows.Security.Credentials.PasswordVault, Windows.Security.Credentials, ContentType=WindowsRuntime]` (https://sites.utexas.edu/glenmark/?p=394). Users report the type is not found or gives "Bad IL format" in pwsh 7 (Stack Overflow question 68888521). The cause is UNCONFIRMED. A not-found read throws HRESULT 0x80070490 (UNCONFIRMED). API reference: https://msdn.microsoft.com/en-us/library/BR227088.

### macOS

Uses `/usr/bin/security` and the login Keychain generic password store. Not measured locally.

Save, through `security -i`, which reads commands from stdin until EOF (https://ss64.com/mac/security.html). One line is written to its stdin:

```
add-generic-password -U -s nativ -a <provider> -w <secret>
```

- `-U` updates an existing item (https://ss64.com/mac/security-password.html).
- go-keyring quotes the values (https://raw.githubusercontent.com/zalando/go-keyring/master/keyring_darwin.go). How quotes and backslashes inside a secret are escaped is UNCONFIRMED.
- The secret travels inside `security`'s stdin, so the process arguments show only `security -i`.
- Keep the line under 4095 bytes. go-keyring rejects longer lines because `security` splits them and a failed add can be hidden.
- go-keyring stores the value base64-encoded with the prefix `go-keyring-base64:` so reads do not come back as hex. Whether nativ does the same is UNCONFIRMED.
- The exit code of `security -i` may not show a failed inner command (UNCONFIRMED). Check the save with a presence check.

Read, with the secret on stdout only:

```
security find-generic-password -s nativ -a <provider> -w
```

Reading with `-w` can trigger a Keychain access prompt. Running `-w` with no value prompts on the terminal, not stdin (UNCONFIRMED), so nativ does not rely on it.

Presence, with stdout discarded so the value is never printed:

```
security find-generic-password -s nativ -a <provider>
```

Without `-w` it prints attributes only and should not decrypt, so no prompt is expected (UNCONFIRMED).

Delete:

```
security delete-generic-password -s nativ -a <provider>
```

Not found and store unavailable:

- Not found: the output contains the text "could not be found". go-keyring detects not-found by this text, not by the exit code. Exit code 44 (errSecItemNotFound, -25300) is UNCONFIRMED and is a secondary signal.
- Store unavailable: a locked keychain or a headless SSH session gives errSecInteractionNotAllowed (-25308; UNCONFIRMED). Any other non-zero exit without the "could not be found" text is also unavailable.

Latency: 20-100 ms per call (UNCONFIRMED). A Keychain prompt adds the user's wait time.

### Linux

Uses `secret-tool` from libsecret, which talks to a Secret Service over D-Bus. Package names: `libsecret-tools` on Ubuntu is confirmed by apt (local probe 2026-11-30). `libsecret-tools` on Debian and `libsecret` on Fedora and Arch are UNCONFIRMED. Source: <https://manpages.debian.org/testing/libsecret-tools/secret-tool.1.en.html>.

Save. With piped stdin, `store` reads the secret up to EOF, and a newline is kept as part of the password. So the secret is written with no trailing newline. Local probe 2026-11-30: store from piped stdin exited 0, and lookup returned exactly the value, with no newline added:

```
secret-tool store --label="nativ <provider> API key" service nativ account <provider>
```

Read, which prints the secret on stdout:

```
secret-tool lookup service nativ account <provider>
```

Presence, with stdout discarded (spawn stdio `ignore`). The exit code decides, with 0 meaning found. `search` is not used because it prints the secret. The local probe (2026-11-30) showed a `secret = <value>` line in its output:

```
secret-tool lookup service nativ account <provider>
```

Delete:

```
secret-tool clear service nativ account <provider>
```

The man page documents exit status 0 for success and non-zero for failure, with no specific codes. Local probe 2026-11-30: `clear` of a missing item exited 1 with empty stderr. `clear` of a present item exited 0, and a lookup after it exited 1.

Not found and store unavailable. The rule was checked on WSL2 Ubuntu (local probe 2026-11-30), except where noted. The rule the adapter follows:

- Exit 0: found.
- Exit 1 with empty stderr: not found (seen for lookup and clear, local probe 2026-11-30).
- Non-zero with stderr text: store unavailable. The adapter returns its own token and does not forward the text.
- Known stderr texts: "Cannot autolaunch D-Bus without X11 $DISPLAY" (headless; https://bugs.qastaging.launchpad.net/ubuntu/+source/libsecret/+bug/1420914), "The name org.freedesktop.secrets was not provided by any .service files" (no Secret Service), "Cannot spawn a message bus when AT_SECURE is set" (https://bbs.archlinux.org/viewtopic.php?id=291847).
- `secret-tool` not installed: spawn error ENOENT, which is unavailable with an install hint.
- A locked keyring may need a GUI unlock. A headless run may fail or hang, so every spawn has a timeout (the adapter uses 10 s).
- WSL2 Ubuntu (local probe 2026-11-30): with no session bus, or a session bus with no Secret Service, every call exited 1 with a stderr message naming `org.freedesktop.secrets`. A keyring daemon without a `login` collection made `store` exit 1 with a stderr message about the missing collection. Both are unavailable. A default WSL Ubuntu has no `secret-tool` and no keyring daemon. Containers: UNCONFIRMED.

Latency: 10-14 ms per lookup on WSL2 Ubuntu (local probe 2026-11-30). Desktop Linux and unlock prompts: UNCONFIRMED.

### Approach

The alternative is a prebuilt npm package, `@napi-rs/keyring` 2.1.2 (published 2026-10-19, MIT, https://github.com/Brooooooklyn/keyring-node, npm https://registry.npmjs.org/@napi-rs/keyring). It wraps the Rust `keyring` crate. `keytar` was archived on 2022-12-15, needs libsecret on Linux and ships prebuilt binaries only for supported Node and Electron versions (https://github.com/atom/node-keytar), so it is not considered. Other packages, such as cross-keychain, were not checked.

| | OS commands | @napi-rs/keyring 2.1.2 |
| :--- | :--- | :--- |
| Native build steps | None | None. Prebuilt optionalDependencies for darwin x64 and arm64, win32 x64, ia32 and arm64-msvc, linux x64 and arm64 (gnu and musl), linux arm gnueabihf, linux riscv64 gnu and freebsd x64. No node-gyp. |
| Size | No package | Main package 48,574 bytes unpacked. Platform binary size unmeasured (UNCONFIRMED). |
| Maintenance | Three small adapters owned by nativ (Windows, macOS, Linux) | Actively released |
| Supply chain | Nothing new from npm | One npm package, a Rust crate chain and platform binaries. Licence MIT. |
| Latency | About 0.5 s warm and 1.1 s cold on Windows (measured); 20-100 ms on macOS and Linux (UNCONFIRMED) | Milliseconds after module load (UNCONFIRMED) |
| Linux headless | Needs a Secret Service | Needs a Secret Service. The Linux backend (Secret Service or keyutils) is UNCONFIRMED. |

Recommendation: use the OS commands, with one adapter behind `set`, `get`, `has` and `delete`, each returning `ok`, `not_found` or `unavailable`. Add no new dependency. The reason: a provider key is saved and read rarely, so the Windows cost of about 0.5 s warm is acceptable. The OS commands add no native build, no platform binaries and no npm supply chain, and the headless and Secret Service limits are the same either way. Revisit `@napi-rs/keyring` only if Windows latency proves too slow. Test on real Windows, macOS and Linux before release.
