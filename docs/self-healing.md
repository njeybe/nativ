# Running nativ hands-free

This guide covers how nativ keeps working without you: how agents claim tasks, what happens when something goes wrong, and when and how nativ asks for you. Each step links to its command in the [reference](reference.md).

## The loop

The project manager agent repeats this until the milestone is done:

1. `nativ task next` picks the next task whose dependencies are complete.
2. `nativ task start <taskId>` **claims** it. The task must be pending, not blocked, and its dependencies finished. The claim records who took it (`--agent`, or `NATIV_AGENT_ID`) and when.
3. A worker agent does the task inside its `targetFiles`.
4. `nativ task complete <taskId>` runs the verification gatekeeper and completes the task only if it passes.

Give each parallel agent, and each extra session on the same checkout, its own `NATIV_AGENT_ID`. With an id set, another agent's `task start`, `task complete` or `task block` on a task with a claim younger than 4 hours is refused, and `task next` skips it, so two agents never do the same work. `task complete` and `task block` read the id from `NATIV_AGENT_ID` only. A caller with no `NATIV_AGENT_ID` is never refused because of a claim. Separately, `task complete` re-checks the task after verification. For any caller, with or without an id, it changes nothing and exits 1 if the task was completed, blocked or claimed by another id meanwhile. Reclaiming a fresh claim with `--force` is human only and runs in an interactive terminal; `CI` variables do not open that gate, only `NATIV_HEADLESS_OVERRIDE=1`.

## When something goes wrong

nativ climbs this ladder and stops at the first rung that fixes the problem. Only the last rung reaches you.

| Problem | What happens | Who acts |
| :--- | :--- | :--- |
| Verification fails | The worker fixes the cause and retries. After the third failed check the gate blocks the task itself; the worker undoes its edits to the target files and reports | Agent, then **you** to release |
| A contract lacks a small additive detail (a nullable column, an optional field, a new route) | `nativ task propose-patch`; the Contract Governor applies safe additions | Agent |
| A plan change or lesson is proposed | `nativ review` has another agent decide it (the proposer's role never decides its own); every decision is in the review digest for 30 days | Agent |
| Anything else about a contract | `nativ task escalate`, then triage (`nativ_triage` over MCP, or `nativ triage --all --apply --json`) proves safe fixes in a sandbox and unblocks the task. An escalation without a patch goes to review as a plan change | Agent |
| An agent crashed or its session closed, leaving a task `in_progress` | `nativ task reclaim` returns claims older than 4 hours to pending; new sessions are told which tasks are stale | Agent |
| An AI provider has a network blip or a 5xx error | The call is retried twice with a short, jittered wait, then the next provider is tried | Automatic |
| A destructive change, a credential, a release after three failed checks, or a review the decider cannot settle | Triage returns `REQUIRE_HUMAN_DECISION`, the gate or circuit breaker blocks the task, or the review is held | **You** |
| You want to undo an agent's decision | `nativ digest undo <id>` within 30 days; it returns the record to waiting for you | **You** |

## When nativ needs you

You get a four-part decision card: what the user would see, why it happened, what is affected, and your options. Answer it with `nativ triage <escalationId>` or in Studio's Self-Healing tab. The project manager cannot settle an escalation that is for you, even with `--release`; the command is the same. Routine proposals are decided by another agent first; their outcomes appear in `nativ digest`.

The agent reviews are a convention backed by code, not a sandbox. Read the limits in [Agent review and the digest](reference.md#agent-review-and-the-digest).

To be told without watching the terminal, add a webhook or a command to `.nativ/config.json`. Git ignores that file, so a webhook token stays on your machine:

```json
{
  "notify": {
    "webhook": "https://hooks.slack.com/services/...",
    "events": ["human_decision", "circuit_breaker_tripped"]
  }
}
```

- Slack and ntfy read the message from `text`, Discord from `content`, and any other JSON endpoint gets the task, escalation, question, options and next step as separate fields. Only that fixed set of fields is sent, and each text is masked for secrets first; [the reference](reference.md#nativ-notify-test) lists them.
- A `"command"` gets the same JSON on stdin and in `NATIV_NOTIFY_JSON`. For example, `"command": "notify-send nativ \"$(jq -r .text)\""` shows a desktop notification on Linux.
- Each escalation is announced once. A failed delivery never stops the workflow; it is recorded in `.nativ/notify-state.json` and tried again the next time that escalation comes up.
- Run `nativ notify test` to check the setup.

## Starting a fresh session

The SessionStart hook prints a short orientation: the active task, the next one, blocked tasks, stale tasks and pending escalations, each with the command that handles it. The plan in `.ai/master_plan.json`, not the chat history, is what a new session resumes from.
