---
name: rebase-prs
description: Rebase every open, ready PR into dev (or main) that has fallen behind its base, unless it conflicts, and comment once on each PR that conflicts. Rarely needed, since dev doesn't require PRs to be up to date. Use only when the user runs it or explicitly asks to update, rebase or catch up the open PRs; never after a merge on a session's own initiative.
---

# Rebase PRs that are behind

The `dev` ruleset lets a PR merge when it's behind `dev`, as long as it doesn't conflict and its checks pass, so PRs into `dev` rarely need catching up. `main`'s ruleset still requires the PR to be up to date. This skill catches open PRs up by hand, the same as "Update with rebase" on each PR, for when the user wants it: for example to rerun CI on today's `dev` before merging several PRs, or to find the PRs that conflict and leave each a comment.

It pushes to other PRs' branches, so it's the user's tool: the user runs it, or a session runs it only when the user explicitly asks. A session never runs it after a merge or on its own initiative. Otherwise each PR's own session rebases its branch only when it conflicts or the user asks (the `pull-requests` skill, section 6).

## Run it

From the repository root, in the background, because it waits for GitHub after each rebase and can take a few minutes:

```bash
node .claude/skills/rebase-prs/rebase-prs.mts
```

- PRs into `dev` by default. After a release, add `main` for PRs into `main`.
- `--dry-run` only prints what it would do. Use it when the user asks what's behind, without asking for a rebase.

It acts as the signed-in `gh` user, so the pushes start CI on the rebased PRs.

## What it does with each PR

- **Draft, from a fork, or the release PR from `dev`:** skipped. A session is still pushing to a draft, and rebases it itself if it conflicts.
- **Behind `dev` and rebases cleanly:** rebased with GraphQL `updatePullRequestBranch` and `updateMethod: REBASE`, never the REST `update-branch`, which merges. `expectedHeadOid` makes it lose to a push that lands at the same moment.
- **Conflicts:** left unchanged, with one comment telling the author to rebase onto `origin/<base>`. A later run doesn't repeat the comment while it still conflicts, and edits it once the conflict is gone.
- **Up to date:** left alone, whatever its checks say.
- **Dependabot's PRs** (author `dependabot`, branch `dependabot/*`), behind or conflicting: never rebased by the script. It comments `@dependabot rebase`, because Dependabot stops updating a PR once someone else pushes to its branch. Report them as asked, not rebased.

## Afterwards

1. Tell the user which PRs were rebased, which conflict, and which were skipped and why. Name each by its ticket's number and title, linked to the PR, as the root's "Tickets and sessions" says, for example "[#183 Async flatMap doesn't close a plain inner iterator](<PR URL>)"; a PR with no ticket, such as Dependabot's or a hotfix, by its title. If the script exits non-zero, report the PRs it couldn't handle and its error output.
2. Never resolve another PR's conflict, merge `dev` into a branch or merge a PR as part of this. Conflicts are for that PR's session or author.
