# CLAUDE.md

`@jenbuska/yielded` is a TypeScript library, published to npm, for lazy async pipelines over sync and async sources: `Yielded(source, …operators, options?)` runs a source through operators, which are async generators, and always gives a `Promise` of the result. A `Promise` an operator's callback returns is awaited before the next operator gets it, `{ concurrent: n }` has up to `n` items in work at once, `[n, order]` says which of them may overtake which, and `Yielded.compose(…operators)` makes one operator of several. See [README.md](README.md) for what it does and [CONTRIBUTING.md](CONTRIBUTING.md) for the branch, PR and release rules and their reasons.

## Where the rules are

This file holds the rules that apply whatever the task. Each area's own rules are in a `CLAUDE.md` in its folder, which Claude Code loads once it reads, writes or edits a file there:

- [`src/CLAUDE.md`](src/CLAUDE.md): the library's code: how a pipeline runs, its public API, what holds everywhere, how to check a change, and its docs. Start here to understand the library. Each folder under it has the rules of its own part:
  - [`src/pipeline/CLAUDE.md`](src/pipeline/CLAUDE.md): starting a pipeline, its loop and jobs, and closing, errors and aborts.
  - [`src/runners/CLAUDE.md`](src/runners/CLAUDE.md): what a runner is, and how the orders differ.
  - [`src/operators/CLAUDE.md`](src/operators/CLAUDE.md): what an operator is, and the steps of adding one.
  - [`src/resolvers/CLAUDE.md`](src/resolvers/CLAUDE.md): what a resolver is, and the steps of adding one.
- [`tests/CLAUDE.md`](tests/CLAUDE.md): the layout of the tests and their helpers.
- [`.github/CLAUDE.md`](.github/CLAUDE.md): CI, workflows and repository settings.

Before opening, updating, rebasing or marking ready a PR, or answering its comments or CI failures, use the `pull-requests` skill (`.claude/skills/pull-requests`). It has the steps and commands; the rules it follows are all in this file.

Before writing, splitting or handing out a ticket, or starting a session for one, use the `tickets` skill (`.claude/skills/tickets`). The Planning session is the one that needs it.

## Pushing back on big changes

The maintainer wants pushback, not agreement, before a big change: in one day (#239, #258, #262) the signal API was redesigned three times, each started without weighing what it disturbed. This applies to every session, Planning and ticket sessions alike.

- Before agreeing to, ticketing or starting a big change, weigh it and say what it costs. A change is big when it touches many files or flows, is breaking, reopens or undoes recently merged work, conflicts with open PRs or tickets, or is likely to open new issues.
- Say what it conflicts with and the churn it brings, a smaller alternative if there is one, and a recommendation for or against. Then do what the maintainer decides.
- Small, contained changes don't need this.
- In a ticket session, a change asked for mid-PR that grows the PR well beyond its ticket gets the same pushback, and usually becomes its own ticket, like other work found along the way ("Tickets and sessions").

## Installing dependencies

- The package manager is pnpm (version pinned in `packageManager` in `package.json`). Never use npm or yarn, and don't create `package-lock.json` or `yarn.lock`.
- The repository is a pnpm workspace (`pnpm-workspace.yaml`): the root package is the library, and `examples/node-ts` and `examples/react-vite` are packages that depend on it with `"workspace:*"`, so they import the built `dist/` through `package.json`'s `exports`, the way an installed copy would.
- Always run pnpm from the repository root, and install with `pnpm install --frozen-lockfile`. Plain `pnpm install` would quietly rewrite `pnpm-lock.yaml`, the only lockfile.
- The lockfile changes only through `pnpm add`, `pnpm remove` and `pnpm update` (or `pnpm install` right after editing a `package.json` by hand). Commit `package.json` and `pnpm-lock.yaml` together.
- The library has **no runtime dependencies**, and gets none without the user's OK. Tooling is a root dev dependency: `pnpm add -D -w <tool>`. An example's dependency: `pnpm add <dep> --filter <example>`.
- Install scripts only run when allowed under `allowBuilds` in `pnpm-workspace.yaml`. On `ERR_PNPM_IGNORED_BUILDS`, ask before allowing one.
- Updating `@playwright/test` means updating CI's Playwright image in the same PR (see `.github/CLAUDE.md`).
- Don't install anything else yourself, such as Playwright browsers, system packages or command-line tools. Ask the user, saying what is needed and why.

## Commands (from the root)

- `pnpm typecheck`: TypeScript 7 (`tsc --noEmit`) over `src/`, `tests/`, `scripts/` and the configs.
- `pnpm lint`: oxlint (`.oxlintrc.json`).
- `pnpm knip`: unused files, exports and dependencies. After knip's table, `scripts/knip-explain.mts` explains each finding and how to fix it.
- `pnpm format` / `pnpm format:check`: oxfmt over the whole repository, Markdown included.
- `pnpm test`: Vitest, the library's tests. `pnpm test:coverage` for coverage, `pnpm test:watch` while working. The slow tests run apart: `pnpm test:scripts` the tests of `scripts/`, `pnpm test:perf` the stress tests, and `pnpm test:all` everything, as CI does.
- `pnpm changelog check`: the files in `changes/` are named after existing issues and have valid sections (it asks GitHub with `gh`). `pnpm changelog release <version>` is the release's, not a session's.
- `pnpm build`: tsdown builds `dist/index.js` and `dist/index.d.ts`, then runs publint and Are The Types Wrong on the result.
- `pnpm test:examples`: builds the library and runs both examples. The browser example needs Playwright's browsers installed (`pnpm --filter react-vite-example exec playwright install chromium firefox webkit`), which you ask the user to do.

Before finishing a change, which is after pushing it and before marking its PR ready ("Branches, commits and PRs"), run `pnpm typecheck`, `pnpm lint`, `pnpm knip`, `pnpm format:check` (or `pnpm format` to fix it), `pnpm changelog check`, `pnpm test` and `pnpm build`, `pnpm test:scripts` for changes to `scripts/` or `tests/scripts/`, `pnpm test:perf` for changes about performance or to `tests/stress/`, and `pnpm test:examples` for changes to `src/` or the examples. A change to Markdown only, such as docs or `changes/` files, needs only `pnpm format:check`, plus `pnpm changelog check` if it touches `changes/`. CI runs these too (see `.github/CLAUDE.md`).

## Tooling

- Node.js 24 for development (`.nvmrc`). The library itself supports Node.js 22 and newer (`engines` in `package.json`), and Chrome 122, Firefox 131 and Safari 18.4 or newer, the first browsers with the native Iterator helpers. It calls the Iterator helpers and `Promise.withResolvers` directly, with no polyfills or fallbacks.
- TypeScript 7 is the native `tsgo` compiler, run as `tsc`. Tools that need the JavaScript TypeScript API (typescript-eslint and similar) don't work with it. The examples keep TypeScript 5 on purpose, to check that the published types work for consumers who haven't moved to 7.
- Source files are plain type-strippable TypeScript (`erasableSyntaxOnly`, `verbatimModuleSyntax`): relative imports with the `.ts` extension, `import type` for types, no enums, namespaces or constructor parameter properties.
- Linting is oxlint, formatting oxfmt (80 columns). There is no ESLint or Prettier. Unused names starting with `_` are allowed.
- Dead code is found by knip (`knip.json`). Delete what it reports rather than ignoring it, and give any ignore in `knip.json` a comment saying why.

## Secrets

The repository is public. No secret or token is ever committed, in any file, branch or commit, including tests, fixtures, examples and docs. There is no npm token anywhere: the Release workflow ([#34](https://github.com/jEnbuska/yielded/issues/34)) will publish with trusted publishing (OIDC), and until it's in place the user publishes by hand. Write placeholders such as `<your-token>` in docs, never a realistic-looking value. GitHub's secret scanning with push protection is the backstop; there is no gitleaks scan. Sessions never ask for, read or handle a real token.

## Security vulnerabilities

Vulnerabilities are reported privately, through the repository's [Report a vulnerability](https://github.com/jEnbuska/yielded/security/advisories/new) form. A report becomes a draft security advisory.

- Never discuss a private report, its details or its fix in public before the advisory is published: no issue, PR, commit message, comment, branch name or label.
- A session that finds a vulnerability itself tells the user in its chat, writes nothing about it on GitHub, and the user decides whether to open a draft advisory.
- The fix is made in the advisory's temporary private fork, never in a branch or PR of this repository. Actions don't run there, so run the checks from "Commands" locally.
- The user merges the fix and publishes the advisory. Sessions never publish, close or change an advisory, and never request a CVE.

## Tickets and sessions

- Every change starts from a GitHub issue. Work found along the way that isn't the ticket's gets its own ticket, not a place in the current PR.
- Every open issue has a status label: `todo` when it isn't started (add it when creating the issue) and `in progress` from the moment work starts. Swap them with `gh issue edit <N> --add-label "in progress" --remove-label todo`. `remove-status-labels.yml` removes both when an issue closes, and `label-issues-on-pr.yml` adds `PR Opened` to the issues a new PR into `dev` closes.
- Tickets go stale as `dev` moves. Before starting work, a session checks its ticket against `origin/dev` as it is now: the files, functions and API it names still exist and work as it says, a bug still reproduces, and nothing in it is already done or changed by a later ticket. Where the ticket is out of date, the session:
  - says so in its chat, naming the difference;
  - updates the ticket's body (`gh issue edit <N> --body-file <file>`), keeping the maintainer's quoted decisions as they are and saying what changed and why;
  - asks the maintainer before going on if the difference changes what to build or touches a decision they made;
  - reports a bug that no longer reproduces rather than fixing it, and the maintainer decides whether to close it;
  - closes a ticket that's already fully done, with a comment linking what did it.
- Every ticket has exactly one type label, which gives its PR's and its session's titles their prefix, one uppercase word:

  | Label           | Prefix    | Work                                                                      |
  | --------------- | --------- | ------------------------------------------------------------------------- |
  | `bug`           | `BUG`     | a bug fix                                                                 |
  | `enhancement`   | `FEATURE` | new API or behaviour                                                      |
  | `documentation` | `DOCS`    | README, JSDoc, docs only                                                  |
  | `test`          | `TEST`    | tests only                                                                |
  | `chore`         | `CHORE`   | tooling, CI, repository rules, Claude guidelines and skills, dependencies |

  A PR that closes tickets of two types takes the type of its main change. The prefix is the rule only: no CI check enforces it.

- Bugs are labeled `bug`, and each has a minimal reproduction, the expected and the actual result. Its fix comes with a regression test that fails without it, shown failing in its PR's CI before any fix is committed ("Branches, commits and PRs").
- Split a ticket that's too big for one PR: pieces that can't be built on their own become sub-issues (`gh issue create --parent <N>`), and work that can becomes a separate ticket.
- One session handles one ticket. Never give a session a group of tickets; the one exception is two tickets so tightly coupled that one PR closes both, which stay with that PR's session.
- The Planning session (the one that writes tickets) starts ticket sessions. A ticket session may start a session only for a sub-issue of its own ticket, or when the user chose that (next rule), each in its own worktree on its own branch. For any other work it finds, it writes a ticket or tells the Planning session, which starts a session for it.
- When the user asks a ticket session to start a session, or says something that would make it start one, the ticket session first asks the user which session should start it: itself, as its own child session, or the Planning session, its parent. It skips the question only when the user already said which. The new session still gets a ticket of its own first.
- Session titles are `<PREFIX> #<TICKET_NUMBER> <description>`, with the ticket type's prefix (above), for example `BUG #40 One count rule for every flow`, from the start. The PR's number never goes in the title, so the session isn't renamed when its PR opens. The Planning session keeps its own title.
- In what a session says to the maintainer (its chat, its wrap-up, its reports to the Planning session), it names work by its ticket's number and title, for example "#183 Async flatMap doesn't close a plain inner iterator", never by a PR number alone: issues and PRs share one number sequence, so a bare number doesn't say which it is. When it means the PR itself (to review, merge or rebase), it says "#183's PR", linked to the PR. Two tickets that one PR closes are named together. On GitHub nothing changes: PR bodies, comments and `Closes #N` keep their numbers, since GitHub links them.

## Branches, commits and PRs

PRs go into `dev`, except the release PR from `dev` into `main`.

- Branch names are `<TICKET_NUMBER>-<name>`, for example `38-sync-reduce`. `hotfix/*` branches have no ticket.
- Commit subjects are `<N> <subject>`, with no `#`, for example `38 Return the value from sync reduce`. Git drops lines that start with `#` when it opens a message in the editor, so a `#N` subject would be lost. `hotfix/*` commits have no ticket number, and Dependabot's start with `Dependabot:`.
- Commit with the GitHub noreply address (`git config user.email`), never a private one: GitHub refuses pushes that expose a private address.
- Sessions commit and push without asking first.
- A PR's title is `<PREFIX> <branch>: <few words>`: its ticket type's prefix ("Tickets and sessions"), its branch name, a colon and a few words on what it changes, for example `BUG 38-sync-reduce: return the value, not a Promise`. A hotfix PR takes the prefix of what it changes. The release PR is titled `Release <version>`, and Dependabot's PRs keep their own titles.
- Every PR into `dev` links an open issue with `Closes #N`, `Fixes #N` or `Resolves #N`, unless it's a hotfix or Dependabot PR; the `PR rules` check fails otherwise. A ready PR that closes a `bug` issue also needs its "Reproduction" section (below).
- Open a draft PR as soon as work on a ticket starts, with an empty commit if there's nothing to commit yet, saying what's planned and what's done. Push often and keep the body current.
- Source commits are pushed first, so the maintainer can start reviewing early: once a change is written (code, tests, docs), the session commits and pushes it, then runs the checks from "Commands" and pushes what they need fixed as further commits. A bug's PR keeps the order of the bug fix rule below (the tests-only commit, its finished, failed run, then `src/`), and pushes early only after that.
- A PR is a draft whenever its session still has a check to run or a change to make, or waits for the maintainer's answer, so the maintainer can't merge or auto-merge work in progress. A bug's PR is a draft while its tests-only run is pending. Before starting any change on a ready PR, such as a CI fix, a review fix, a rebase or a follow-up, including one Auto-fix wakes it for, the session runs `gh pr ready --undo`.
- A bug fix comes in one PR, on `<N>-<name>`, cut from `origin/dev`, with `Closes #N`, which proves the bug before it fixes it:
  1. The PR's first commit holds only the new tests, which fail without the fix: `<N> Add failing tests for <bug>`. It replaces the empty "Start" commit. The session pushes it and opens the PR as a draft.
  2. The session waits until CI's run on that push has finished, with the test jobs failed and nothing else. Until then it commits and pushes no change to `src/`. Then the PR body gets a "Reproduction" section linking that commit (`https://github.com/jEnbuska/yielded/commit/<sha>`) and the finished, failed run (`https://github.com/jEnbuska/yielded/actions/runs/<id>`). The red CI is the proof of the bug, not a failure to fix.
  3. Only then come the fix commits, with its `changes/<ticket>.md` entry. CI goes green and the PR is marked ready, as for any PR.
  - A test for the bug that's added or changed later goes into a tests-only commit too, before the fix commits, and the same wait applies: its run finishes with the test jobs failed before any fix commit comes after it, and that run is linked in the "Reproduction" section. Only tests that can't exist without the fix, such as ones for new API, go in with the fix.
  - The links keep working after the merge: `dev` gets only the PR's squash commit, never the red tests-only commit, and GitHub keeps the PR's own commits. If a rebase changes the tests-only commit's SHA, the links keep pointing to the original. Don't rewrite them.
  - `PR rules` fails a PR that is ready and closes a `bug` issue unless its "Reproduction" section has both links. It can't tell whether the run failed: the session checks that.
- Sessions never delete a remote branch, by any route (`git push --delete`, `gh api`, `gh pr close --delete-branch`): the maintainer does.
- A change users can notice (a fix, a new feature, a changed behaviour or type) adds its entry to `changes/<ticket>.md`, named after the ticket, not the PR, in the format in `changes/README.md`. PRs never edit `CHANGELOG.md`: the release adds the files to it and deletes them. A breaking change is marked `**BREAKING: ` there with how to migrate, says so in the PR, and needs the user's OK before it's made.
- Right after opening its PR, a session turns on PR monitoring if its environment has it (in the Claude desktop app, the PR's Auto-fix switch). On a bug's PR, it wakes the session when the tests-only commit's run fails, which is expected: link the finished run, then fix the bug. Without it, the session checks its PR's comments and reviews whenever it's resumed and before marking the PR ready.
- A session answers every comment a developer leaves on its PR on GitHub, in that comment's own thread, without asking first: questions right away, a requested change once it's solved. Answers about code link a pushed commit or a permalink with its SHA, never a branch.
- A session fixes a CI failure its PR caused. One in something the PR didn't touch, such as a flaky test or the CI setup, it reports first, in a PR comment and to the developer, and works on it only once they say so.
- A high or critical advisory in the dependencies blocks the release (`.github/CLAUDE.md` says how CI audits them). A PR that adds a dependency with such an advisory updates it to the fixed version itself. Any other finding is fixed in its own PR into `dev`.
- A new CodeQL alert on a PR is fixed in that PR. Dismiss an alert only with the user's OK, with the reason in the PR.
- PRs into `dev` land with "Squash and merge": one commit on `dev`, titled with the PR's title and described by its body, whatever the branch's history. The release PR into `main` is never squashed: `main`'s ruleset allows only "Rebase and merge", and the release fast-forwards `main` to `dev` rather than pressing a merge button (CONTRIBUTING.md's "Releases"). The "Create a merge commit" method is off for both. The `<N> <subject>` rule above still holds for the commits on a branch.
- A session updates its own PR's branch only when it's needed: when GitHub reports a conflict, when the maintainer asks, or when the PR below it in a stack moved. It merges `origin/<base>` (`dev`, or the PR below it in a stack) into the branch and pushes with a plain `git push`. That's also how Auto-fix resolves a conflict, so let it. Rebasing onto `origin/<base>` instead is allowed, never required. The `dev` ruleset doesn't require a PR to be up to date, so one that is only behind `dev` stays as it is. Two PRs that are each green can then break `dev` together: CI on the push to `dev` shows it, and a hotfix PR fixes it. The session force-pushes only that branch, without asking, and never updates another PR's branch in any way. The PR is a draft while the session updates its branch (above), so neither the merge's push nor a force-push waits for the checks, which run before `gh pr ready`. A force-push is a plain `git push --force-with-lease`, never `--force`, and never forces a push that was rejected. The `pull-requests` skill has the steps.
- `.claude/settings.json` allows exactly `git push --force-with-lease` without a prompt, and its hook, `scripts/guard-force-push.mts`, denies every other force-push. If the hook denies a push, its message says why: fix that, don't work around it. Any other force-push needs the user's OK in the session's chat.
- The session runs `gh pr ready` only once every change is pushed and the checks from "Commands" pass, without waiting for CI. Before it, the ticket's definition of done holds, apart from CI, and work the PR leaves undone has moved to a sub-issue or a separate ticket. A session that stops to ask the maintainer something marks the PR ready once the answer is handled. Every later change, a CI fix or a review fix alike, follows the same steps: `gh pr ready --undo`, push the change, run the checks, `gh pr ready`.
- After the user merges a PR, the session that made it checks that the ticket closed (`gh issue close` if not). Other PRs aren't updated because of the merge: one that now conflicts gets `origin/dev` merged in by its own session.

## Merging and releasing

- Only the user merges. A session never merges a PR or turns on auto-merge unless the user tells it to for that specific PR, and approval for one PR doesn't carry over to another. Sessions use the user's GitHub login, so GitHub can't enforce this for them.
- Only the user releases and publishes to npm: from Actions → Release once the Release workflow (#34) is in place, and by hand until then (CONTRIBUTING.md's "Releases"). Sessions never run the Release workflow, never run `npm publish`, `pnpm publish` or `pnpm publish:beta`, and never push to `main` or create tags. The one exception is a `dry_run` run of the Release workflow, only when the user asks for one.
