---
name: tickets
description: Steps and gh commands for writing, splitting and handing out tickets in this repository, and for starting one Claude Code session per ticket. Use when writing or updating a ticket, splitting one into sub-issues or separate tickets, starting a session for a ticket, handing a PR over to another session, or after the user merges a PR, to close or update tickets, start sessions for follow-ups and remove its worktree.
---

# Tickets and the sessions that work them

The Planning session writes the tickets and starts one session per ticket. A ticket session uses this skill only to start a session of its own: one for a sub-issue of its ticket, or one the user, when asked as the root's "Tickets and sessions" says, chose to have it start as its child.

The rules are in the root `CLAUDE.md`, under "Tickets and sessions", "Branches, commits and PRs" and "Security vulnerabilities", and in CONTRIBUTING.md's "Opening a pull request". This skill has the steps and commands for following them. Where the two seem to differ, `CLAUDE.md` wins.

## 1. Writing a ticket

Before writing one, check it isn't there already: `gh issue list --state all --search "<words>"`. If it's a big change, push back first, as the root's "Pushing back on big changes" says. A vulnerability never becomes an issue: follow the root's "Security vulnerabilities" instead.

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

### The worktree

One branch, one worktree, one session. A session works on one branch, in a worktree named after that branch, and doesn't switch branches there. Git refuses to check out a branch in two worktrees, and that refusal is what keeps two sessions off the same PR.

Create the worktree and its branch together, then start the session in it:

1. From the main checkout (the first folder `git worktree list` shows), fetch, and create the worktree on a new branch from `origin/dev`. The folder name is the branch name:

   ```bash
   git fetch origin
   git worktree add .claude/worktrees/<N>-<name> -b <N>-<name> origin/dev
   ```

2. Start the session in that folder: in the Claude desktop app, `start_session` with `cwd` set to the worktree's absolute path and `use_worktree: false`. The session works in that folder as it is, on that branch. Its first command there is `pnpm install --frozen-lockfile`: each worktree has its own `node_modules`.

Why it's done this way:

- **Not the app's worktrees.** `start_session` with `use_worktree: true` makes a worktree with a random name, such as `.claude/worktrees/amazing-lehmann-0e2888`, and gives a freed folder to the next session once one is archived. A folder then doesn't tell which ticket it belongs to, and one folder ends up holding several tickets' sessions in turn.
- **From a freshly fetched `origin/dev`, never a local `dev`**, which may be behind. Claude Code loads `.claude/settings.json` and `CLAUDE.md` when a session starts, so a worktree from an old `dev` starts without the latest rules or the force-push permission and hook, and doesn't get them by rebasing later.
- **The main checkout stays on `dev`.** Never check out a ticket branch there: it would block that branch's worktree. Your own temporary branches, such as a reproduction you make yourself, also go in `.claude/worktrees/<branch>`, not in a scratch folder elsewhere.
- **`.claude/*` stays in `.gitignore`**, so oxlint, oxfmt and knip skip `.claude/worktrees`, and Vitest looks only in `tests/`. Otherwise the checks in one worktree would run over all the others.

### A bug's two worktrees

A bug's session has two branches, so it has two worktrees, both named after their branch. It works in both, and goes between them with `cd`, never `git switch`:

- **`.claude/worktrees/<N>-repro`**, for the reproduction PR. You create it, as above but on `<N>-repro`, and start the session in it:

  ```bash
  git fetch origin
  git worktree add .claude/worktrees/<N>-repro -b <N>-repro origin/dev
  ```

- **`.claude/worktrees/<N>-<name>`**, for the fix PR. The session creates it, beside the first, once it has pushed the failing tests, cut from `origin/<N>-repro`. A change to the reproduction's tests is made in the repro worktree, and the fix worktree then rebases onto it. The `pull-requests` skill's section 9 has the commands.

### The title and brief

Title the session `#<N> <description>` (the root's pattern before the PR exists). The session renames itself to `#<N> (PR #<PR>) <description>` once its PR is open, as the `pull-requests` skill says.

The brief is the only context the session has. Point to the rules rather than retyping them, and include:

- **The ticket**: its number and repository, and `gh issue view <N>` to read it. Say that the session handles only this ticket.
- **The maintainer's decisions** that matter for it, in their words, if the ticket doesn't already quote them.
- **The worktree and branch**: the folder you made and its branch. Say that the session runs `pnpm install --frozen-lockfile` there first, works and pushes from there, and doesn't create another worktree or switch branches. For a bug, say that it's in `<N>-repro`'s worktree, and that it creates `<N>-<name>`'s beside it for the fix.
- **For a bug, the reproduction PR first**: a draft from `<N>-repro` with only the failing tests and `Reproduces #N`, then the fix PR on `<N>-<name>` on top of it, as the root's "Branches, commits and PRs" and the `pull-requests` skill's section 9 say. The session owns both, and closes the reproduction PR after the fix merges.
- **The rules to follow**: the root `CLAUDE.md`, and the `pull-requests` skill for the PR. Name an area's `CLAUDE.md` if the ticket is in it. Say whether a `changes/<ticket>.md` entry is needed.
- **Done when**: the ticket's own, plus the PR's: the checks from the root's "Commands" pass, the PR is marked ready once CI is green, its comments are answered, and after the merge the ticket is closed.
- **Where to leave notes**, if the sessions share a notes folder.

For example:

```text
Work ticket #38 in jEnbuska/yielded (`gh issue view 38`). This session handles only #38.

The maintainer decided: "<their words>".

- Follow the root CLAUDE.md and src/CLAUDE.md, and the `pull-requests` skill for the PR. Users notice this change, so add `changes/38.md`.
- You're in `.claude/worktrees/38-repro`, a worktree on branch `38-repro`, cut from `origin/dev`. Run `pnpm install --frozen-lockfile` first. Don't switch branches here.
- It's a bug: first the draft reproduction PR from `38-repro`, with only the failing test and `Reproduces #38`; then the fix PR from `38-sync-reduce`, in its own worktree `.claude/worktrees/38-sync-reduce`, cut from `origin/38-repro`, as the `pull-requests` skill's section 9 says.
- Done when: the ticket's "Done when" holds, the checks from CLAUDE.md's "Commands" pass, CI is green and the PR is marked ready, every review comment is answered, and after the merge #38 is closed and the reproduction PR closed with its branch deleted.
```

## 4. Handing a PR over

When the session that made a PR can't carry on with it (it was archived, or its context ran out), start one session to take it over. Never let two sessions push to the same branch.

1. Stop or archive the old session first, if it's still running.
2. Give the new session a worktree of the PR's branch, named after it, `.claude/worktrees/<branch>`, not a new branch from `dev`, so it pushes to the same PR. For a bug, do this for both branches, `<N>-repro` and `<N>-<name>`, and start the session in the repro worktree. `git worktree list` shows where each branch is checked out. Work from the main checkout:
   - **The old worktree is still there**, under that name: take it over if `git -C .claude/worktrees/<branch> status --short --branch` shows the branch with no changes and nothing ahead of `origin/<branch>`. Bring it up to the pushed branch with `git fetch origin`, then `git -C .claude/worktrees/<branch> merge --ff-only origin/<branch>`.
   - **No worktree has the branch**: create one and bring it up to the pushed branch:

     ```bash
     git fetch origin
     git worktree add .claude/worktrees/<branch> <branch>
     git -C .claude/worktrees/<branch> merge --ff-only origin/<branch>
     ```

     If there's no local branch yet, `git worktree add` makes one from `origin/<branch>`.

   - **Anything else**, such as uncommitted or unpushed work in the old worktree, or the branch checked out in an app-made worktree with a random name or in the main checkout: ask the user before removing or changing it. Git won't check out one branch in two worktrees.

   Then start the session with `cwd` on that folder and `use_worktree: false`, as in section 3, and `pnpm install --frozen-lockfile` as its first command. If the branch is behind `dev`, the new session rebases it, as the `pull-requests` skill says. Its worktree then has the current `.claude/settings.json`, but Claude Code reads it only from the session's next start (section 3).

3. Title it with the PR from the start: `#<N> (PR #<PR>) <description>`.
4. The brief has what section 3 lists, plus the PR's number and branch (for a bug, both PRs and both branches), what's done and what's left (the PR body should say), and any review comments still unanswered. The new session reads the PR body and comments first (`gh pr view <PR> --comments`).

## 5. After the user merges a PR

1. Check that the ticket closed: `gh issue view <N> --json state`, and `gh issue close <N>` if not. For a bug, check that its reproduction PR is closed too. The PR's session does both; whoever gets there first does it.
2. Close a parent issue once its last sub-issue is closed and nothing in its own scope is left.
3. Update the tickets the merge changed: one whose scope the PR covered in part, one that now needs a different approach, or one that waited for this PR ("Needs #N merged first"). Edit their bodies, as section 1 says.
4. Start sessions for the follow-ups: the sub-issues and tickets the PR moved its undone work to, and the tickets that were waiting for it (section 3).
5. Remove the PR's worktree and its local branch once the PR is merged or closed and its session archived. For a bug, that's both worktrees and both branches, once the reproduction PR is closed too. The app doesn't remove worktrees it didn't create, so they stay until removed by hand. From the main checkout:

   ```bash
   git worktree remove .claude/worktrees/<branch>
   git branch -D <branch>
   git worktree prune
   ```

   - `git worktree remove` refuses a worktree with modified or untracked files. Never add `--force`: ask the user what the changes are first.
   - Use `git branch -D`, not `-d`: "Rebase and merge" puts new commits on `dev`, so git sees the branch's own commits as unmerged and `-d` refuses.
   - `git worktree prune` drops git's records of worktree folders that were deleted some other way.

Don't rebase other PRs that fell behind: the user or each PR's own session catches them up, as the root says.

### Housekeeping

Now and then, clear out what merged PRs left behind, from the main checkout:

1. `git fetch --prune origin`, which drops the remote branches deleted on GitHub.
2. Delete the local ticket branches whose remote branch is gone: they show `[origin/<branch>: gone]` in `git branch -vv`. Delete each with `git branch -D <branch>`, after checking that its PR is merged or closed (`gh pr list --state all --head <branch>`). Git refuses to delete a branch a worktree has checked out, so remove that worktree first, as step 5 says.
3. Remove worktrees left on a detached HEAD after a merge (`git worktree list` shows `(detached HEAD)`), as step 5 says, once you know no running session uses them. If one has uncommitted changes, ask the user what they are first.
