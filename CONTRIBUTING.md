# Contributing to nativ

These rules are for people and for AI agents working on this repository. How to build and test is in
[For maintainers](docs/reference.md#for-maintainers). What gets built next is in the
[roadmap](https://github.com/njeybe/nativ/issues/151).

## Issues

- One issue describes one outcome. Search the open and closed issues before you file a new one.
- Reproduce a bug on the current `dev` first. Say what happens, why, what you expect, the version and the severity.
- For a feature, give the goal, the reason, what it does and a "done when" list.
- Leave out names, code and data from other projects.
- Assign the issue to the person who filed it.

## Project board

Work is tracked on the [nativ board](https://github.com/users/njeybe/projects/3). Every issue has a card with:

| Field | Values |
| :--- | :--- |
| Work type | Bug, Feature, Improvement or Task |
| Risk | **High**: nativ can say done when it is not, lose work, leak secrets or stop working. **Medium**: something misbehaves or changes for users, but there is a way around it. **Low**: small or cosmetic, or it only affects this repository |
| Release | The version it ships in. Set the GitHub milestone to the same version |

Move the card when the work moves, not at the end of the day or the session:

| Column | Meaning |
| :--- | :--- |
| On Hold | Work had started, then paused. Comment why |
| Backlogs | Found and needs action, not started |
| In Progress | Being worked on right now |
| For Testing | Ready to be tested |
| Failed Testing | Testing found a problem. Comment what failed |
| In Testing | Being tested right now |
| For review | Has, or is ready for, a pull request into `dev` or `main` |
| For Release | Merged into `dev`, not released yet. Release is set |
| Done | Released. Keep the Release version |
| Blocked | Agents must not pick this up. Only the owner moves a card out |
| Won't Do | Decided against. Only the owner decides this |

A merge into `dev` is not a release. If GitHub moves a card to Done because its issue was closed, move it back to
For Release until that version is published.

### Moving a card from the terminal

This needs the `project` scope once: `gh auth refresh -s project`.

```bash
gh project view 3 --owner njeybe --format json --jq .id                     # the project id
gh project field-list 3 --owner njeybe --format json                        # field and option ids
gh project item-list 3 --owner njeybe --format json --limit 200             # card ids
gh project item-edit --project-id <project> --id <card> --field-id <field> --single-select-option-id <option>
```

## Pull requests

- Work on a branch from `dev` and open the pull request into `dev`. One issue for each pull request.
- Merge only when all checks pass.
- After the merge, close the issue with a comment that names the pull request, and move the card to For Release.
