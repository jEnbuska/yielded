---
name: tickets
description: Steps and gh commands for writing, splitting and handing out tickets in this repository, and for starting one Claude Code session per ticket. Use when writing or updating a ticket, splitting one into sub-issues or separate tickets, starting a session for a ticket, handing a PR over to another session, or after the user merges a PR, to close or update tickets and start sessions for follow-ups.
---

# Tickets and the sessions that work them

The Planning session writes the tickets and starts one session per ticket. A ticket session uses this skill only to start a session of its own: one for a sub-issue of its ticket, or one the user, when asked as the root's "Tickets and sessions" says, chose to have it start as its child.

The rules are in the root `CLAUDE.md`, under "Tickets and sessions", "Branches, commits and PRs" and "Security vulnerabilities", and in CONTRIBUTING.md's "Opening a pull request". This skill has the steps and commands for following them. Where the two seem to differ, `CLAUDE.md` wins.

## 1. Writing a ticket

Before writing one, check it isn't there already: `gh issue list --state all --search "<words>"`. A vulnerability never becomes an issue: follow the root's "Security vulnerabilities" instead.

A ticket has:

- **A title** that says what changes, in a few words: `Sync reduce returns a Promise`, not `reduce bug`.
- **Why**: a short paragraph on the problem or the goal, enough for a session that knows nothing else.
- **A bug's reproduction**: a minimal snippet, the expected result and the actual one. The snippet becomes the failing test of the bug's reproduction PR, so keep it close to a test.
- **Decided by the maintainer**, when the maintainer has settled a question: their words, quoted, with the date. A session follows these as they're written, and doesn't reopen them.
- **Scope**: what to change, file by file or area by area, and what's out of scope.
- **Done when**: what has to be true for the PR to be marked ready, checkable by the session itself. For a change users can notice, include its `changes/<ticket>.md` entry; for docs only, say no `changes/` file is needed.
- **Labels**: `todo`, and one of `bug`, `enhancement` or `documentation`.

```bash
gh issue create --title "<title>" --label todo --label bug --body-file <file>
```

Write the body to a file first rather than passing it with `--body`: Markdown with backticks and quotes breaks shell quoting.

To change a ticket later, edit its body (`gh issue edit <N> --body-file <file>`) rather than adding the change in a comment, so the body stays the one place a session reads. If a session is already working it, tell that session what changed.

## 2. Splitting a ticket

As the root says, pieces that can't be built on their own become sub-issues, and work that can becomes a separate ticket.

- **Sub-issue**: `gh issue create --parent <N> ...`. It's part of the parent's work, and the parent closes when its last piece lands.
- **Separate ticket**: a plain `gh issue create`. Mention the ticket it came from in its "Why".

Slice tickets so their PRs touch different files and can merge in any order. Two PRs that edit the same lines conflict, and whichever merges second has to be rebased by hand.

- Put work on one file in one ticket where it fits. The files many tickets want to touch are the root `CLAUDE.md`, `src/CLAUDE.md`, `README.md` and the skills: say in the ticket's scope which of them it changes, and don't hand out two tickets that change the same section at the same time.
- Changelog entries don't conflict: each ticket has its own `changes/<ticket>.md`.
- When one ticket really needs another's change first, say so in its "Why" ("Needs #N merged first"), and start its session only after that PR merges.
- Two tickets so tightly coupled that one PR must close both go to one session (the root's one exception). Otherwise, if two tickets keep wanting the same change, merge them into one ticket rather than giving one session both.

## 3. Starting a session for a ticket

One session per ticket, as the root says. Before starting one:

1. Check that nobody is working the ticket: it has `todo`, not `in progress`, and no open PR closes it: `gh issue view <N> --json labels,closedByPullRequestsReferences`. In the Claude desktop app, `list_sessions` with `linked: true` shows the sessions already started.
2. Check that the ticket's body has everything in section 1, and fix it first if not.

Start the session in its own worktree, cut from an up-to-date `dev`. Bring the local `dev` up to `origin/dev` first with `git fetch origin dev:dev`, which only fast-forwards, and cut the worktree from it: in the Claude desktop app, `start_session` with `use_worktree: true` and `source_branch: "dev"`, which takes a local branch. Claude Code loads `.claude/settings.json` and `CLAUDE.md` when a session starts, so a worktree from an old `dev` starts without the latest rules or the force-push permission and hook, and doesn't get them by rebasing later.

Title the session `#<N> <description>` (the root's pattern before the PR exists). The session renames itself to `#<N> (PR #<PR>) <description>` once its PR is open, as the `pull-requests` skill says.

The brief is the only context the session has. Point to the rules rather than retyping them, and include:

- **The ticket**: its number and repository, and `gh issue view <N>` to read it. Say that the session handles only this ticket.
- **The maintainer's decisions** that matter for it, in their words, if the ticket doesn't already quote them.
- **The branch**: `<N>-<name>`, from `origin/dev`, or for a bug on top of `<N>-repro`.
- **For a bug, the reproduction PR first**: a draft from `<N>-repro` with only the failing tests and `Reproduces #N`, then the fix PR on `<N>-<name>` on top of it, as the root's "Branches, commits and PRs" and the `pull-requests` skill's section 9 say. The session owns both, and closes the reproduction PR after the fix merges.
- **The rules to follow**: the root `CLAUDE.md`, and the `pull-requests` skill for the PR. Name an area's `CLAUDE.md` if the ticket is in it. Say whether a `changes/<ticket>.md` entry is needed.
- **Done when**: the ticket's own, plus the PR's: the checks from the root's "Commands" pass, the PR is marked ready once CI is green, its comments are answered, and after the merge the ticket is closed.
- **Where to leave notes**, if the sessions share a notes folder.

For example:

```text
Work ticket #38 in jEnbuska/yielded (`gh issue view 38`). This session handles only #38.

The maintainer decided: "<their words>".

- Follow the root CLAUDE.md and src/CLAUDE.md, and the `pull-requests` skill for the PR. Users notice this change, so add `changes/38.md`.
- It's a bug: first the draft reproduction PR from `38-repro`, cut from `origin/dev`, with only the failing test and `Reproduces #38`; then the fix PR from `38-sync-reduce`, built on top of it.
- Done when: the ticket's "Done when" holds, the checks from CLAUDE.md's "Commands" pass, CI is green and the PR is marked ready, every review comment is answered, and after the merge #38 is closed and the reproduction PR closed with its branch deleted.
```

## 4. Handing a PR over

When the session that made a PR can't carry on with it (it was archived, or its context ran out), start one session to take it over. Never let two sessions push to the same branch.

1. Stop or archive the old session first, if it's still running.
2. Start the new session in a worktree of the PR's branch, not a new branch from `dev`, so it pushes to the same PR. Bring the local branch up to the pushed one first (`git fetch origin <branch>:<branch>`), If the branch is behind `dev`, the new session rebases it, as the `pull-requests` skill says. Its worktree then has the current `.claude/settings.json`, but Claude Code reads it only from the session's next start (section 3).
3. Title it with the PR from the start: `#<N> (PR #<PR>) <description>`.
4. The brief has what section 3 lists, plus the PR's number and branch (for a bug, both PRs and both branches), what's done and what's left (the PR body should say), and any review comments still unanswered. The new session reads the PR body and comments first (`gh pr view <PR> --comments`).

## 5. After the user merges a PR

1. Check that the ticket closed: `gh issue view <N> --json state`, and `gh issue close <N>` if not. For a bug, check that its reproduction PR is closed too. The PR's session does both; whoever gets there first does it.
2. Close a parent issue once its last sub-issue is closed and nothing in its own scope is left.
3. Update the tickets the merge changed: one whose scope the PR covered in part, one that now needs a different approach, or one that waited for this PR ("Needs #N merged first"). Edit their bodies, as section 1 says.
4. Start sessions for the follow-ups: the sub-issues and tickets the PR moved its undone work to, and the tickets that were waiting for it (section 3).

Don't rebase other PRs that fell behind: the user or each PR's own session catches them up, as the root says.
