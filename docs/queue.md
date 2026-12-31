# Queue runner

`nativ run` starts the queue. It takes the next tasks of the active milestone,
runs their workers in parallel, merges each finished task into a milestone branch, runs a milestone
check and the documenter, archives the milestone and moves on to the next one. Nothing in the loop
is an LLM choosing the order: the plan's dependencies and target files decide what runs.

You can leave it running. It keeps working through your sleep, and it pauses instead of failing when
your Claude usage limit is reached.

## Start and stop

```bash
nativ run [targetDir] [--concurrency <n>] [--engine <engine>] [--detach]
nativ run status [targetDir] [--json]
nativ run pause [targetDir] [--resume] [--after-step] [--json]
nativ run stop [targetDir] [--now]
```

Older `nativ queue` names still work; see [Deprecated command names](reference.md#deprecated-command-names).
Use startup options only when starting the queue. A project folder named like a subcommand, such as
`status`, is passed with a leading `./`.

- `nativ run` holds the terminal and the orchestrator lock until the queue stops. Press Ctrl+C
  once to stop after the active runs finish or twice to stop now.
- `--concurrency <n>` sets the workers at once, from 1 to 8 (default 2).
- `--engine <engine>` is `cli` (default) or `native`.
- `--detach` starts the queue as a background process, prints its pid and writes its log to
  `.nativ/queue.log`.
- `stop` asks the running queue to stop after its active runs. `--now` aborts the active runs
  instead; their tasks go back to pending.
- `pause` stops new work and lets active runs finish. Add `--after-step` to hold active agents
  after their current step. `nativ run pause --resume` clears the pause. Use `--json` for the result
  as JSON. Only the Studio's pause route, `POST /api/pipeline/queue/pause`, needs the owner key.
- `status` shows the state, the milestone, active runs, holds and any pause. `--json` prints the
  queue state as JSON. It also prints "The queue is not running." when nothing holds the lock.

The Studio's routes for starting, stopping and pausing the queue, and its task abort route, need the owner key. A
request without it is refused with `HUMAN_KEY_REQUIRED` (403).

Only one queue runs per project. The Studio can start and stop the same queue; whichever host
started it owns it until it stops.

While the queue owns the plan, `nativ task start` refuses to claim tasks, with a message that names
`nativ run stop`. Queue workers are the exception.

### Stopping chat agents

`nativ stop [targetDir] [--task <id>] [--clear]` asks the agents you run in chat to stop writing.
Without `--task` it applies to all chat agents; with `--task <id>` only to the lane holding that
task. The flag expires after 2 hours, and `--clear` removes it at once. Queue workers ignore it:
use `nativ run stop` for them.

## Milestone branches

The queue never changes the branch you have checked out. Each milestone gets its own branch:

- Branch `nativ/<milestoneId>` (the prefix is `queue.branchPrefix`). It starts from the previous
  milestone's branch while that branch is not yet merged into your base branch, and from the base
  branch otherwise. An existing branch is reused.
- Worktree `.worktrees/milestone-<milestoneId>` holds the branch. Task worktrees start from its tip.
- Each finished task is merged into the milestone worktree, then its checks run there. A task whose
  merge conflicts is held for you.
- The merge uses the same [combined check](reference.md#combined-check) as `nativ worktree merge`,
  with the milestone branch as the receiving branch. A clash gives the task out again, with the clash
  in its notes. After three clashes the task is blocked, which holds the queue as described under
  [Holds](#holds).

When a milestone is archived, the queue notifies you that it is ready on its branch. To take it in,
merge it yourself from your checkout:

```bash
git merge nativ/<milestoneId>
```

The next milestone stacks on this branch until you merge it, so merge in milestone order. A held
merge conflict is resolved with `nativ worktree merge <taskId>`.

## Milestone check, documenter and archive

When every task of a milestone is settled and merged, the queue runs three steps in order:

1. **Check.** Every task's own check runs on the milestone branch, then a verifier reviews the
   milestone. A failed check gets one automatic fix round (`queue.maxFixRounds`); a second failure
   holds the queue.
2. **Documenter.** The documenter task, run on the model in `roles.documenter`, updates the docs listed in `queue.docFiles`. By default
   those are `README.md`, `CHANGELOG.md` and `docs/`, when each exists.
3. **Archive.** The milestone is archived with the regression command, `queue.regressionCommand` when
   set, then the queue moves to the next milestone. It waits for you only when
   `queue.pauseBetweenMilestones` is `true`.

## Holds

When nothing can run, the queue holds and tells you why. It keeps checking, so releasing a task in
the Studio lets it continue. Holds are kept in `.nativ/queue.json`:

| Hold | Meaning |
| :--- | :--- |
| `attempts` | A task failed its checks three times |
| `escalation` | A task has an open escalation |
| `blocked` | A task is blocked; release it from the Studio Decision Queue |
| `merge_conflict` | A finished task does not merge into the milestone branch |
| `check_failed` | The milestone check failed after its fix round, or the archive's suite timed out twice |
| `docs_blocked` | The documenter task is blocked |

A blocked task, documenter included, holds the move to the next milestone, because milestones run in
dependency order.

## Usage limit

When your Claude usage limit is reached, the queue pauses and does not fail the task.

- A pause is not a failed attempt. It runs no check, so the three-attempt counter does not move, and
  the queue does not count it toward "stopped twice".
- The queue reads the reset time from the limit message and resumes the same session at that time,
  plus one minute. Without a reset time it waits 20 minutes, then sends one short probe call. If the
  probe is limited too, the wait doubles, up to 4 hours.
- A reset more than an hour away is announced once with the resume time. The Studio shows a banner
  when the wait is longer than a day.
- If the saved session cannot be resumed, the queue starts a fresh run in the same worktree, keeping
  the work already on disk.

A paused queue keeps its state across restarts. A new host picks up the pause at its resume time.

## Configuration

Set the queue in `.nativ/config.json` under `queue`. Every key is optional:

```json
{
  "queue": {
    "concurrency": 2,
    "branchPrefix": "nativ/",
    "maxFixRounds": 1,
    "docFiles": ["README.md", "CHANGELOG.md", "docs/"],
    "regressionCommand": "npm test",
    "pauseBetweenMilestones": false
  }
}
```

| Key | Default | Meaning |
| :--- | :--- | :--- |
| `concurrency` | `2` | Workers at once, 1 to 8. `--concurrency` overrides it |
| `branchPrefix` | `nativ/` | Prefix of the milestone branches |
| `maxFixRounds` | `1` | Automatic fix rounds per milestone, 0 to 3 |
| `docFiles` | `README.md`, `CHANGELOG.md`, `docs/` | Files the documenter may change |
| `regressionCommand` | none | Suite run before each milestone is archived |
| `pauseBetweenMilestones` | `false` | Wait for you after each archived milestone |

The milestone verifier and the fix round use the models in `roles.verifier` and `roles.worker`. The old `queue.checkModel` and `queue.fixModel` keys are ignored; `nativ doctor` names their replacements.

A value out of range stops the queue at start, and the message names the key.
