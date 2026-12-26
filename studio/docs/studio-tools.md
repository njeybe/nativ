# nativ Studio · Screen guide

These tools live under Settings → Technical.

Open studio-tools.html and choose a screen, a state and a width. The preview uses a sample shop.
It makes no real changes. Use a made-up key when trying the key form.
The first 14 screens have desktop and phone images. Overview also has a tablet image.

## How Studio explains things

- Start with what happened. If someone needs to decide, explain the effect of each choice.
- Keep familiar names such as worktree, API key and benchmark. Use everyday language around them.
- Name the affected task before showing its number. Include a file name only when it helps identify a change.
- Explain errors in one or two sentences. Say what is safe, what is uncertain and what to try next.
- Show commands when someone needs them to sign in or install a tool. Show code when they ask to see changes.
- Keep warnings specific. Say what will be deleted, what can be undone and whether work will start.
- Use the wording in the matching preview state. Replace the shop examples with the project’s actual details.
  Never guess the reason for a failure or promise a result that Studio hasn’t confirmed.

## Across all screens

- Keep Overview, Agents, Tasks, Activity and Models in the main navigation. Open Settings from the gear.
  Use the existing StudioShell, Navigation, ProjectStamp, PlanControls and SettingsButton.
- Keep the dark theme, neutral surfaces and familiar icons. Pair every status color with words.
  Use teal for success, coral for failed or blocked work and gold for attention.
- Keep the sidebar above 1000 px, the narrow rail from 681 to 1000 px and the bottom dock on smaller screens.
  Let titles wrap at spaces. Give buttons their own room and at least 44 px in both directions.
- Tab moves through actions in reading order. Enter or Space activates a button. Left and Right switch tabs.
  Keep the current choice visible. Preserve the search, filters and scroll position when returning.
- Open details on the right or full-screen on a phone. Focus the heading unless a field is the next step.
  Keep focus inside the open panel. Start confirmations on Cancel. Escape closes one layer without applying changes.
  Return focus to the original button or the nearest heading if the button is gone.
- Opening, searching, copying, filtering and refreshing need no confirmation. Prevent duplicate submissions.
  Announce results once. If a reply is lost, say “Check the latest activity before trying again.”
  Check what happened before offering another attempt. Never repeat the action automatically.
- Loading shows placeholders. Empty screens explain what is missing. Errors say “Couldn’t load {section}.”
  Offer “Try again” and keep the rest of the page readable.
- Offline shows “Studio can’t reach nativ Core.” and “Showing the last update from {time}. Changes are paused.”
  Keep saved information readable. Disable changes until Studio reconnects. “Try again” only checks the connection.
  With no saved information, show “No saved project in this browser. Changes are paused.”
- Reuse Card, ListRow, Button, IconButton, Tabs, Sheet, Inspector, Dialog, Skeleton, Notice and EmptyState.

## Overview

- “3 task updates since 09:25” opens Activity. Larger screens show how many tasks finished, started or became blocked.
  “Needs you” opens decisions and history. A blocked task only counts here if someone must decide.
- Keep one panel for the active milestone and blocked work. “50%” and “3 of 6 done” describe the current milestone.
  Select the ring or “All tasks” to see the tasks. Select Done, Running, Queued or Blocked to narrow the list.
  Hovering or focusing a count highlights its part of the ring. Leave dropped tasks out of progress.
- Show the reason for a blocker, such as “A coupon applied free shipping twice. All 3 attempts failed.”
  “Review task” opens the task without releasing it. If several tasks are blocked, open the full blocked list.
  If none are blocked, show “No blocked tasks”.
- Active agents shows the role, model, task, time and last ten minutes of work. Select a run for details.
  “All agents” opens Agents. Keep the task number with the last word of its title.
- Recent activity shows the four latest events. Up next shows queued work and the planned model.
  “View all” opens Activity or queued Tasks. Select a task for details.
- Align section actions on the right. On phones, move longer text below the buttons and use two columns for counts.
  Keep the ring interactive when the “All tasks” label no longer fits.
- Empty shows “No milestones yet”, “Ask the architect to plan the first tasks.” and “View tasks”.
  Offline shows “Last known runs” and “Saved activity”. Keep the last reported time.
- Reuse Overview, Progress, BlockedWork, ActiveRuns, RoleMark and LiveFeed.

## Models → Providers

- Assignments, Providers and Benchmarks share the Models page. “Manage providers” opens Providers.
  Keep agent groups in Assignments. Reuse LiveModels, ModelForm, Tabs, FormField and Input.
- Group Claude CLI, Codex CLI, Gemini CLI and Antigravity CLI under “Command line”.
  Group Claude API, OpenAI API and Gemini API under “API keys”.
- Each row shows the connection, reason, number of models, “Last checked {time}” and a next step.
  A provider that is signed out or not installed shows no number of models.
  “Connected” shows the sign-in method or key source. “Signed out” offers Connect or Add key.
  “Not installed” offers “Install steps”. “Could not be checked” offers “Retry”.
- “Refresh all” checks all seven. “Refresh {provider}” checks one. Show “Refreshing…” and keep existing results visible.
  On partial failure, say “6 of 7 providers checked. Antigravity CLI didn’t respond.” Retry only that provider.
  Empty shows “No providers found”. If none are connected, say “Choose a provider to connect your first model.”
- “Connect” starts sign-in immediately. “Finish signing in through your browser.” appears while waiting.
  “Sign in with a command” reveals the command and “Copy command”. On failure, keep that option open.
  Success says “{provider} connected.” Refresh the available models.
- Gemini CLI needs a separate sign-in. Show “Sign in through Gemini CLI, then refresh here.”
  If it is missing, give the installation command and “Refresh Gemini CLI”. Studio does not install it.
- “Models” distinguishes Available and Unavailable. Say “Sign in to use this model.” or
  “Your current access doesn’t include this model.” Offer only available choices for future runs.
  Keep the original model visible on work that already started.

### API keys

- Focus the password field in “Add key” or “Replace key”. Explain “Studio saves your key in the system credential
  store and sends it only to {provider}.” Never show any part of a saved key. Never keep a draft.
- “Save key”, “Replace key” or Enter submits a nonblank key once. Clear the field immediately, including on
  failure, when leaving the screen or when access changes. “Checking the key with {provider}…” becomes
  “Key accepted and saved.” only after the provider accepts it.
- If refused, say “The provider didn’t accept this key. Check it and try again.” If the previous key may have
  changed, say “Your previous key may no longer work. Check the connection before starting another task.”
- If the system credential store is unavailable, explain that the key can be set in the environment. Disable saving.
  For an environment key, show “This key is set in your computer’s environment. You can only change it there.”
  Offer no replacement or removal here. Empty shows “No API providers found”.
- Changing a key asks for the 6-digit code shown in the terminal where Studio runs. Show the wrong, expired
  and too-many-tries states separately, each with its next step.
- “Remove the {provider} key?” explains that the saved key will be removed from this computer and a new key
  will be needed to use that provider again. Cancel or Remove key. Confirm “Key removed.” and refresh the connection.

## Tasks → Worktrees

- “Worktrees keep each task’s changes separate.” Show the destination, task title, readiness and next step.
  “Changes” shows the branch and pending work. “View pending changes” reveals the code on request.
  Empty shows “No worktrees available”. Reuse Worktrees, ListRow, Sheet, Input and Dialog.
- Keep Merge off while a task is running. Say “Wait for the task to finish before merging.”
  A worktree whose task is running can be neither merged nor removed.
  For other blockers, explain which decision or check is still needed.
- “Merge into main?” names the task and branch. All changes, including unfinished edits, go into main.
  After a successful merge, the separate branch and worktree are removed. Cancel or Merge.
- “Remove this worktree?” warns that the worktree, branch and all changes on it will be permanently deleted.
  Require the exact branch name before enabling “Remove worktree”. Cancel leaves the work untouched.
- Name the task after success. On conflict, say “Nothing was lost” only when confirmed.
  Otherwise ask the person to check the branch. If removal fails, offer Refresh to see what remains.

## Agents → Message and run details → Message agent

- Show the role, model, task and past messages. “No messages yet” keeps the message box available.
  Reuse AgentIdentity, Inspector, Sheet and FormField.
- “Message to {role}” accepts up to 2,000 characters. Enter adds a line. Send or Ctrl/⌘ Enter sends once.
  Keep focus in the box. “Sent · Waiting for the next step” becomes “Delivered” or “Read at step {number}”
  when the agent picks it up. Only show a step when reported.
- “Couldn’t send. Your message is still here.” keeps the draft. “This agent has finished. You can still read
  its messages.” closes the message box. Never send to a different run.

## Tasks → Blocked and Overview → Needs you → Blocked work

- Show the task, what went wrong and “3 of 3 attempts used”. Empty shows “No blocked tasks”.
  Reuse TaskDetail, Inspector, Status, FormField and Dialog.
- Ask for “Reason for release”. “Release this task?” shows the reason and the effect. In this example,
  “This puts the task back in the queue with three more tries.” Mention new tries only if they are available.
- Cancel or Release task. “Task released. Check Tasks to see when work resumes.” keeps release separate from starting work.
  If still blocked, keep the reason and ask the person to review the latest information.

## Activity → Usage

- “Usage and cost estimates” shows Day, Model and Role. Each view shows Tokens and Estimate.
  Keep the same project total when changing views. Group days by when each task started. Reuse ChoiceGroup and Card.
- “Estimated cost at API rates” shows what the same usage would cost. “A subscription isn’t billed per token.”
  If a price is missing, show a dash. Count the tokens and explain that the estimate leaves out that cost.
  Empty shows “No usage recorded yet”. No confirmation is needed.

## Overview → Needs you → Escalations

- “Triage finds issues Studio can fix and flags the rest for you.” Show whether automatic fixes are on.
  List the affected tasks and explain what’s at stake for the shop. Empty shows “No escalations waiting”.
- “Run triage?” names one task. “Triage both escalations?” covers both open issues in the example.
  Explain whether Studio can apply allowed fixes or only suggest them. Cancel, Run triage or Triage all.
- “Checking escalations…” leads to “Resolved automatically”, “Fix suggested” or “Needs a decision”.
  Explain the result. For example, replacing the saved cart could remove items a shopper wanted to keep.
  If one check fails, keep the other results and retry only the failed check. Reuse ReviewList and Inspector.

### Settings → Project → Triage

- “Automatic triage” checks issues and applies allowed fixes. Choose “Only safe additions to contracts” or
  “All non-destructive fixes”. Show counts for checked issues, automatic fixes and decisions sent for review.
- “Save triage settings?” shows the choice and explains when checks start or stop. Cancel or Save changes.
  “Triage settings saved for this project.” Done or Escape returns to the previous screen.
  Triage settings are saved for the project, not for a session.
  Empty shows “No triage settings available”. Reuse LiveSettings, Switch, Select and Dialog.

## Tasks → Risk

- “Changed files” starts with the highest risk. Name the task, risk, reason and file.
  “Sign-in changed, and a check failed.” explains why to look at that file first. Reuse LiveTasks and Inspector.
- “View changes” opens the diff for the selected task and file. If several tasks changed it, offer a choice.
  Focus the file heading. Back returns to the same row. Empty shows “No changes to review yet”.
  If the diff is missing, say “Studio couldn’t show the changes for this file.” No confirmation is needed.

## Overview → Needs you → Code style

- State the choice in everyday language. “Should the app report a problem or keep going with a backup value?”
  Show the evidence. “6 files” means six files use the current approach. Reuse Inspector, Card and Dialog.
- Explain both choices. “Follow nativ” reports the problem so someone can fix it. “Follow codebase” keeps
  using a backup value, which may leave the problem unnoticed.
- Confirm “Follow nativ?” or “Follow codebase?” and “This guides future work. Existing files won’t change.”
  Cancel or repeat the choice. Confirm what agents will do next. Empty shows “No code style decisions waiting”.

## Activity → Decisions

- “Decision digest” shows “Since last look” or “All”. Include who decided, when, what changed and why.
  “No new decisions” offers “All decisions”. Reuse ActivityLog, ChoiceGroup, Notice and Dialog.
- “Mark as seen” applies to displayed decisions immediately. Opening the list alone leaves them unread.
- “Undo this decision?” names the decision and what will be restored. “Completed work will stay in place.”
  Cancel or Undo decision. Show “Undone” on success. If undo is unavailable or expired, show
  “You can no longer undo this decision.” Return focus to that decision.

## Models → Benchmarks

- “Tasks that passed on the first try” shows results by milestone, oldest to newest.
  Model and Role compare first tries and typical completion times. Reuse ChoiceGroup, Card, Status and Dialog.
- “Latest benchmark” shows the latest set of checks on this computer, with date, time taken and results.
  The milestone chart describes past tasks. Only one benchmark report is available.
- “Run a benchmark?” explains that the new report replaces the last one. Cancel or Run benchmark.
  Show “Benchmark running on this computer…” until it finishes. Prevent repeat starts.
  On success announce the new report. If the run fails, keep the previous report when available.
  “No benchmark results yet” offers Run benchmark.

## Find or run

- Ctrl/⌘ K opens the command palette. Focus “Find a page, task or action”. Search task titles or numbers.
  Up and Down choose a result. Enter opens it. Escape restores focus. Tab reaches each action.
- “Go to” opens any page or Settings. “Search tasks” opens local search. On Tasks, press / outside a text field
  to focus search. “Refresh project” checks for updates and says “Project refreshed.” No confirmation is needed.
- “No matching commands or tasks” offers “Clear search”. Offline keeps saved results and disables refresh.
  Keep actions that change work out of the palette. Reuse DashboardSearch, Dialog, Input and ListRow.
