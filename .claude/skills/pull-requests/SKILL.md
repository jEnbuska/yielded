---
name: pull-requests
description: Steps and gh commands for working a ticket's PR in this repository, from the draft to ready. Use when opening a PR, pushing to or updating one, turning on Auto-fix, answering a review comment, review or PR comment, handling a CI failure or merge conflict on it, rebasing it onto dev, marking it ready, or after the user merges it.
---

# Working a PR

The rules are in the root `CLAUDE.md`, under "Tickets and sessions", "Branches, commits and PRs" and "Merging and releasing". This skill has the steps and commands for following them. Where the two seem to differ, `CLAUDE.md` wins.

## 1. Start

1. Title the session `#<N> <description>`, for example `#38 Sync reduce returns a Promise`, unless it already is. It keeps that title: the PR's number never goes in it (the root's "Tickets and sessions"). In the Claude desktop app it's the `set_session_title` tool with `session_id: "self"`.
2. Check the ticket against `origin/dev` as it is now, and handle what's out of date, as the root's "Tickets and sessions" says.
3. Set the ticket's status label: `gh issue edit <N> --add-label "in progress" --remove-label todo`.
4. Open a draft PR into `dev` as soon as work starts, so the PR list shows what's being worked on. For a bug, that's the reproduction PR (section 9). Otherwise, if there's nothing to commit yet, start with an empty commit:

   ```bash
   git commit --allow-empty -m "<N> Start"
   git push -u origin <branch>
   gh pr create --draft --base dev --title "<branch>" --body-file <file>
   ```

   - The title is the branch name, with a colon and a few words when the branch name doesn't explain the PR.
   - The body links the ticket with `Closes #N` from the start, and says what's planned and what's done so far.

## 2. Turn on PR monitoring

Right after opening the PR, turn on PR monitoring if the environment has it, except on a bug's reproduction PR (section 9). Only the session itself can, so don't wait to be asked.

- In the Claude desktop app it's the PR's Auto-fix switch: the `set_monitor` tool with `auto_fix: true` and `address_comments: true`. It wakes the session on review comments, CI failures and merge conflicts. If the tool is refused, say so.
- Without PR monitoring, check the PR's comments and reviews whenever the session is resumed and before marking the PR ready (section 4 has the commands).
- `gh event listen` is a GitHub preview, so don't rely on it.

## 3. While working

- Push often and keep the PR body current, as the root says.
- If users can notice the change, add its entry to `changes/<ticket>.md` as `changes/README.md` says, and run `pnpm changelog check`.
- Commit subjects follow the root's commit format. If git opens a `#N` message in the editor, for example when a rebase stops on a conflict, restore its subject before saving, because git drops lines that start with `#`.

## 4. Answering comments

The root's rule says which comments to answer, when, and what to link. The commands:

1. List review comments and their ids: `gh api repos/{owner}/{repo}/pulls/<PR>/comments`.
2. Reply to a review comment in its thread: `gh api repos/{owner}/{repo}/pulls/<PR>/comments/<ID>/replies -f body='...'`. `<ID>` is the thread's first comment, because GitHub doesn't take replies to replies, so for a reply use its `in_reply_to_id`.
3. Reviews and plain PR comments have no threads: `gh pr view <PR> --comments` shows them, and `gh pr comment <PR> --body '...'` answers them, quoting the comment being answered.
4. Push the commit before linking it. Link it as `https://github.com/<owner>/<repo>/commit/<sha>`, or a line as `https://github.com/<owner>/<repo>/blob/<sha>/<path>#L<n>` (`#L<n>-L<m>` for a range).
5. List the replies in the session's chat, linking each one.

## 5. CI failures

What to do about each kind of failure is in the root's "Branches, commits and PRs": one the PR caused, one it didn't, the dependency audit and CodeQL. `.github/CLAUDE.md` says what CI runs, and what the audit and CodeQL check. The commands:

- A bug's reproduction PR has red test jobs on purpose: don't fix them (section 9).
- See why a run failed: `gh pr checks <PR>`, then `gh run view <run-id> --log-failed`. The dependency audit is a `pnpm audit --audit-level=high` step, run only on PRs into `main`; its log names the package, the advisory and the patched version.
- List the PR's open CodeQL alerts: `gh api "repos/{owner}/{repo}/code-scanning/alerts?ref=refs/pull/<PR>/merge&state=open"`.
- Dismiss an alert, only with the user's OK: `gh api -X PATCH repos/{owner}/{repo}/code-scanning/alerts/<number> -f state=dismissed -f dismissed_reason='false positive' -f dismissed_comment='...'` (or `won't fix`), and put the reason in the PR.

## 6. Rebasing

The rules are the root's (only the PR's own branch, rebased, never merged). Rebase only when it's needed:

- GitHub reports a conflict with the base (`gh pr view <PR> --json mergeable` says `CONFLICTING`, or Auto-fix wakes the session for one);
- the maintainer asks;
- a branch the PR builds on moved: `<N>-repro` under a bug's fix branch (section 9), or the PR below it in a stack.

A PR that's only behind `dev` can merge as it is: the `dev` ruleset doesn't require it to be up to date. Don't rebase it just because `dev` moved.

Before every force-push:

```bash
git fetch origin
git rebase origin/<base>
git merge-base --is-ancestor origin/<base> HEAD   # must succeed
git log --oneline origin/<base>..HEAD             # only the PR's own commits
```

Then run the checks the root asks for before a force-push, and push with `git push --force-with-lease`, never `--force`. Run it exactly like that, on its own, with no `cd`, `&&`, pipe, `2>&1` or refspec: `.claude/settings.json` lets that command run without a prompt, and the hook `scripts/guard-force-push.mts` checks it first. The hook denies the push unless the branch is the current one, isn't `dev` or `main`, has an open PR, and has `origin/<base>` as an ancestor after it fetches the base, and its message says which check failed. Fix that and push again; don't rephrase the push to get around it.

When the user updates the PR's branch on GitHub ("Update with rebase", or the `rebase-prs` skill), the next `git push --force-with-lease` is rejected. Never force it. Put the local commits on top of the rebased branch and push again:

```bash
git fetch origin
git rebase origin/<branch>
git push --force-with-lease
```

With no local commits that aren't pushed, `git reset --hard origin/<branch>` replaces the rebase.

When `rebase-prs` finds a PR that conflicts, it leaves one comment on it, and the PR's own session rebases it.

## 7. Marking it ready

Mark it ready as soon as the session stops working on it, as the root says, without waiting for CI. For a bug, only the fix PR.

1. If it conflicts with its base, rebase onto `origin/<base>` (section 6). If it's only behind, leave it.
2. Check what the root requires before `gh pr ready`: the local checks, the ticket's definition of done apart from CI, undone work moved to a sub-issue or a separate ticket (the command is in the root's "Tickets and sessions"), and, without PR monitoring, every comment answered.
3. Run `gh pr ready`. List the checks that can only run after merging in the PR body.

Afterwards, fix CI failures and quick review fixes with the PR still ready. For a requested change bigger than a quick fix, run `gh pr ready --undo` first, and `gh pr ready` once it's pushed.

## 8. After the user merges

Only the user merges (the root's "Merging and releasing"). After they do, check that the ticket is closed, and close it with `gh issue close <N>` if it isn't, for example when a different PR resolved it or no PR was needed. After a bug's fix PR merges, also close its reproduction PR (section 9).

Don't run `rebase-prs` or rebase other PRs: one that's only behind `dev` can still merge, and one that now conflicts is rebased by its own session.

## 9. A bug's two PRs

A bug fix comes in two PRs, both this session's own, as the root's "Branches, commits and PRs" says.

The session has a worktree for each branch, both named after their branch (the `tickets` skill, section 3): it starts in `.claude/worktrees/<N>-repro`, and creates `.claude/worktrees/<N>-<name>` beside it for the fix. It goes between them with `cd`, never `git switch`, and keeps each branch in its own folder. The commands below start in the folder named before each block. In the Claude desktop app, add the fix worktree to the session's folders once it's made (`request_directory` with its absolute path): a `cd` into a folder outside them doesn't last past the command, and the force-push hook checks the branch of the folder the session is in.

### The reproduction PR

It replaces section 1's empty "Start" commit: it's the first draft PR the bug's session opens. In `.claude/worktrees/<N>-repro`, on `<N>-repro`, cut from `origin/dev`:

```bash
# add only the failing tests, then commit them
git push -u origin <N>-repro
gh pr create --draft --base dev --title "<N>-repro: failing test for <bug>" --body-file <file>
```

- The body says `Reproduces #N` (never `Closes`), what the tests show (the expected and the actual result), and `Fix PR: not opened yet`.
- Check that the tests fail for the bug's reason, with the assertion the ticket describes, and that everything else passes: `pnpm typecheck`, `pnpm lint`, `pnpm knip`, `pnpm format:check` and `pnpm build`. Its CI should be red only in the test jobs.
- It has no Auto-fix (section 2), so check its comments by hand whenever the session is resumed, and before marking the fix PR ready.

### The fix PR

Create the fix worktree from the pushed reproduction. In `.claude/worktrees/<N>-repro`:

```bash
git fetch origin
git worktree add ../<N>-<name> -b <N>-<name> origin/<N>-repro
cd ../<N>-<name>
pnpm install --frozen-lockfile
# fix the bug and commit
git push -u origin <N>-<name>
gh pr create --draft --base dev --title "<N>-<name>" --body-file <file>
```

- The body says `Closes #N` and `Reproduction: #<repro PR>`.
- Edit the reproduction PR's body to link it: `gh pr edit <repro PR> --body-file <file>`.
- Turn on Auto-fix for the fix PR (section 2).

### Changing the tests

Change the tests in `<N>-repro`'s worktree, then rebase the fix branch onto it. Both worktrees share one repository, so the fix worktree sees the new `<N>-repro` commit without a fetch. In `.claude/worktrees/<N>-<name>`:

```bash
cd ../<N>-repro
# change the tests, commit, git push
cd ../<N>-<name>
git rebase <N>-repro
git push --force-with-lease
```

### Rebasing both onto `dev`

The two branches move together. Rebase them onto `dev` only when either conflicts with it or the maintainer asks, not because `dev` moved. Rebase `<N>-repro` onto `origin/dev` in its worktree, then move the fix branch's own commits onto the rebased `<N>-repro`. Until it's pushed, `origin/<N>-repro` is still the old reproduction, so it marks where the fix's own commits start. Then force-push each branch from its own worktree, as section 6 says. In `.claude/worktrees/<N>-<name>`:

```bash
cd ../<N>-repro
git fetch origin
git rebase origin/dev
cd ../<N>-<name>
git rebase --onto <N>-repro origin/<N>-repro
# run the checks on the fix branch, then
git push --force-with-lease
cd ../<N>-repro
git push --force-with-lease
```

If `<N>-repro` has a commit the fix branch hasn't got yet, rebase the fix branch onto it first ("Changing the tests").

### CI

Red test jobs on the reproduction PR are its point, not a failure to fix (section 5). Any other failure there, such as lint, typecheck or `PR rules`, is a real one. The fix PR has to be green like any other PR.

### After the fix PR merges

Close the reproduction PR with a comment linking the merged fix. The maintainer deletes its branch: sessions never delete a remote branch (the root's "Branches, commits and PRs").

```bash
gh pr close <repro PR> --comment "Fixed by #<fix PR>, which merged with these tests."
```

Then check that the ticket closed (section 8).
