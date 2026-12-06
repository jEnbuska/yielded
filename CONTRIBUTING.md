# Contributing

Thank you for helping with Yielded. This page is for people who change the library. If you only use it, the [README](README.md) is for you.

Yielded has two long-lived branches:

- **`dev`** is the default branch. All work lands here.
- **`main`** holds what has been released to npm. It only ever receives `dev`.

## Setting up

You need Node.js 24 (the version in [`.nvmrc`](.nvmrc)) and pnpm, in the version pinned in `packageManager` in [`package.json`](package.json). With [Corepack](https://nodejs.org/api/corepack.html), `corepack enable` picks it up. The library itself supports Node.js 22 and newer (`engines` in `package.json`), and CI runs the tests and the Node example on Node 22, 24 and 26.

```bash
pnpm install --frozen-lockfile
```

Always run pnpm from the repository root. The root package is the library, and [`examples/node-ts`](examples/node-ts) and [`examples/react-vite`](examples/react-vite) are workspace packages that use the built library the way a project that installs it from npm would.

## Scripts

| Command              | What it does                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`     | TypeScript 7 type check                                                                            |
| `pnpm lint`          | [oxlint](https://oxc.rs/docs/guide/usage/linter)                                                   |
| `pnpm knip`          | Unused files, exports and dependencies ([knip](https://knip.dev)), with an explanation per finding |
| `pnpm format`        | Formats everything with [oxfmt](https://oxc.rs/docs/guide/usage/formatter); `format:check` checks  |
| `pnpm test`          | Vitest, the library's tests                                                                        |
| `pnpm test:scripts`  | The tests of `scripts/`, which are slow                                                            |
| `pnpm test:perf`     | The stress tests: large datasets and timing-based benchmarks                                       |
| `pnpm test:all`      | All of the above, as CI runs them                                                                  |
| `pnpm test:coverage` | The library's tests with a coverage report in `coverage/`                                          |
| `pnpm changelog`     | `check` checks the files in `changes/`; `release <version>` adds them to `CHANGELOG.md`            |
| `pnpm build`         | Builds `dist/` with tsdown and checks the package with publint and Are The Types Wrong             |
| `pnpm test:examples` | Builds the library and runs both examples                                                          |

The browser example needs Playwright's browsers once: `pnpm --filter react-vite-example exec playwright install chromium firefox webkit`.

### Before you push

Run `pnpm typecheck`, `pnpm lint`, `pnpm knip`, `pnpm format:check`, `pnpm changelog check`, `pnpm test` and `pnpm build`, `pnpm test:scripts` when you change `scripts/` or `tests/scripts/`, `pnpm test:perf` when your change is about performance or touches `tests/stress/`, and `pnpm test:examples` when you change `src/` or the examples. CI runs the same checks on every PR, with `pnpm test:all` for the tests.

## How the code is organised

[`src/CLAUDE.md`](src/CLAUDE.md) describes the three flows (sync, async and parallel), where each operator and resolver lives, and the rules they follow: the same behaviour in every flow, lazy evaluation, closing the source when stopping early, and calling the native Iterator helpers directly, without polyfills. It's written for Claude Code sessions, and it's the reference for people too.

## The rules

|                                | Into `dev`                                                                                                                                                              | Into `main`                                                                                                                   |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Allowed source                 | A PR that links an open issue (for a bug, with its [reproduction](#fixing-a-bug) linked), a `hotfix/*` branch in this repository, or a [Dependabot](#dependabot) update | `dev` of this repository                                                                                                      |
| Direct pushes                  | Refused, for everyone                                                                                                                                                   | Refused, for everyone                                                                                                         |
| Force-pushes and deletion      | Refused, for everyone                                                                                                                                                   | Refused, for everyone                                                                                                         |
| Must be up to date with target | No: a PR that's only behind `dev` can merge                                                                                                                             | Yes                                                                                                                           |
| Checks that must pass          | `Lint, format, typecheck & build`, the `Test`, `Node example` and `Browser example` jobs, `PR rules`, and CodeQL's `Analyze` jobs and `CodeQL` check                    | The same, with CodeQL's code scanning rule in place of its checks; on these PRs the checks job also runs the dependency audit |
| How it lands                   | Squash and merge, titled with the PR's title                                                                                                                            | Fast-forward, by hand until the Release workflow (#34)                                                                        |
| Who merges                     | The maintainer                                                                                                                                                          | The maintainer                                                                                                                |

Every CI job runs on every PR, whatever it changes, so a required check never waits for a job that was skipped. The jobs are in [`ci.yml`](.github/workflows/ci.yml).

## Opening a pull request

1. Find or open an issue, and start your branch from `dev`. Name it `<TICKET_NUMBER>-<name>`, for example `38-sync-reduce`.
2. Start each commit message with the ticket number and a space, without `#`: `38 Return the value from sync reduce`. Git deletes lines that start with `#` as comments whenever it opens a message in your editor, such as when a merge or rebase stops on a conflict, so a `#N` subject would be lost. Commits on a `hotfix/*` branch have no ticket number.
3. If users can notice the change (a fix, a feature, a changed behaviour or type), write its changelog entry to `changes/<ticket>.md`, as [`changes/README.md`](changes/README.md) describes, not to [`CHANGELOG.md`](CHANGELOG.md).
4. Open the PR against `dev`, with `Closes #N`, `Fixes #N` or `Resolves #N` in its description. The issue has to be open; it closes when the PR merges. Title the PR `<PREFIX> <branch>: <few words>`, where the prefix is the issue's type: `BUG` (label `bug`), `FEATURE` (`enhancement`), `DOCS` (`documentation`), `TEST` (`test`) or `CHORE` (`chore`: tooling, CI, repository rules, dependencies). For example `BUG 38-sync-reduce: return the value, not a Promise`.
5. Merge `dev` into the branch when it conflicts with it (see [When a PR can merge](#when-a-pr-can-merge)). A PR that's only behind `dev` doesn't need it.

A bug fix comes with a test that fails without it, shown failing in the same PR's CI before any fix is committed (see [Fixing a bug](#fixing-a-bug)). A new operator or resolver works in all three flows, is tested in each, and has JSDoc with an example whose shown output is the real output.

When an issue is too big for one PR, split it. Pieces that can't be built on their own become [sub-issues](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues) of the original issue (`gh issue create --parent <N>`). Work that can be built on its own becomes a separate issue. The same goes for whatever a PR leaves undone: move it to a sub-issue or a separate issue before the PR merges.

### Fixing a bug

A bug fix comes in one PR into `dev`, with `Closes #N`, which proves the bug by red CI before it fixes it:

1. The PR's first commit holds only the new tests, which fail without the fix: `<N> Add failing tests for <bug>`. Push it and open the PR as a draft.
2. Wait until CI's run on that push has finished, with the test jobs failed and nothing else, before you commit or push any change to `src/`. Then add a "Reproduction" section to the PR description, linking that commit (`https://github.com/jEnbuska/yielded/commit/<sha>`) and the failed run (`https://github.com/jEnbuska/yielded/actions/runs/<id>`).
3. Only then commit and push the fix, with its `changes/<N>.md` entry. CI goes green and the PR is marked ready.

A test for the bug that's added or changed later goes into a tests-only commit too, before the fix, and its run has to finish failing before a fix commit follows it; link that run too. The squash merge never puts the red tests-only commit on `dev`, but GitHub keeps the PR's own commits, so its link keeps working, even after a rebase changes its SHA. The `PR rules` check fails a ready PR that closes a `bug` issue without both links, but it can't tell whether the run failed.

The details are in [`CLAUDE.md`](CLAUDE.md)'s "Branches, commits and PRs".

## When a PR can merge

A PR into `dev` merges once every required check has passed on its current head commit and it doesn't conflict with `dev`. It doesn't have to be up to date: one that's only behind `dev` merges as it is. The release PR into `main` must also be up to date with `main`. This holds for the maintainer too: the rulesets have no bypass.

The trade-off: two PRs that are each green can break `dev` when combined. CI runs on every push to `dev`, so that shows within minutes of the merge, and a hotfix PR fixes it.

PRs into `dev` land with "Squash and merge", so a PR's branch history doesn't reach `dev`: only one commit does, titled with the PR's title. When a PR conflicts with its base, or the maintainer asks, merge the base into it and push:

```bash
git fetch origin
git merge origin/dev
git push
```

Or press "Update branch" on the PR and pick "Update with merge commit". After GitHub updates the branch, fetch and merge it into your local branch before pushing again. Rebasing onto `dev` is still allowed, with `git push --force-with-lease`, but never required.

GitHub's rebase drops empty commits, but `git rebase` keeps them. So "Update with rebase" on a draft PR whose only commit is an empty "Start" commit moves the branch to the base's tip, and GitHub then closes the PR. Merge the base in instead.

A merge doesn't make the other open PRs update. Whoever opened a PR, or the Claude Code session that made it, merges `dev` in when it conflicts. The maintainer can also catch every open PR up at once with the [`rebase-prs`](.claude/skills/rebase-prs/SKILL.md) skill, which is rarely needed now.

## Answering review comments

The maintainer reviews PRs on GitHub. Answer every comment on your PR on GitHub, in that comment's thread, so the PR records what was asked and what came of it. Reviews and plain PR comments have no threads, so answer them with a PR comment that quotes them. When the answer is about code, link the commit or a permalink to the line, not a branch, which moves.

Claude Code sessions follow the same rules, which are in [`CLAUDE.md`](CLAUDE.md), with the commands in the [`pull-requests` skill](.claude/skills/pull-requests/SKILL.md). A session force-pushes only its own PR's branch, and the hook [`scripts/guard-force-push.mts`](scripts/guard-force-push.mts) denies any other force-push.

## Reporting a security vulnerability

Don't open a public issue or pull request about a vulnerability. Report it privately with the [Report a vulnerability](https://github.com/jEnbuska/yielded/security/advisories/new) form. Include the affected version, the steps to reproduce it and its impact.

## Hotfixes

A hotfix is a `hotfix/*` branch into `dev` that doesn't need an issue. It's released like everything else, through `dev`. Only branches in this repository count, because a fork can name a branch anything, so a fix from a fork links an issue.

## Dependabot

Dependabot keeps the GitHub Actions in the workflows up to date and does nothing else. [`.github/dependabot.yml`](.github/dependabot.yml) checks `dev` weekly and opens one PR into `dev` with every action that has a release at least a week old. Every action is pinned to a commit SHA, with its version in a comment, and Dependabot updates both.

- Its PRs don't link an issue: `PR rules` lets a PR through without one when Dependabot opened it from a `dependabot/*` branch.
- To update one, comment `@dependabot rebase` rather than rebasing it yourself: once someone else pushes to its branch, Dependabot stops updating it.
- It doesn't update the npm dependencies; they're updated by hand, in a PR that links an issue. Dependabot alerts flag new advisories for them, and the release PR into `main` runs `pnpm audit --audit-level=high`.

## Releases

Only the maintainer releases. A release publishes `dev`'s current commit to npm as the version in `package.json`.

1. In a PR into `dev`, set the new version in `package.json`, following [Semantic Versioning](https://semver.org/), and run `pnpm changelog release <version>`. It adds the entries of every file in `changes/` to `CHANGELOG.md` under `## [<version>] - <today>`, grouped by section with BREAKING entries first, and deletes the files. It changes nothing if a file is invalid, there are none, or the version is already in `CHANGELOG.md`.
2. Open the release PR from `dev` into `main`, titled `Release <version>`:

   ```bash
   gh pr create --base main --head dev --title "Release <version>"
   ```

3. When every check has passed on it, fast-forward `main` with `git push origin origin/dev:refs/heads/main`. GitHub accepts it because the release PR has that exact commit with passing checks, and marks the PR as merged.
4. Publish from an up-to-date `main` with `pnpm publish --access public`, or `pnpm publish:beta` for a pre-release under the `beta` tag.

The Release workflow ([#34](https://github.com/jEnbuska/yielded/issues/34)) will replace steps 3 and 4: run by the repository owner from **Actions → Release**, it will check the release PR, fast-forward `main` to that exact commit, publish it to npm with provenance and tag it `v<version>`.

### Never press the merge button on a release PR

"Rebase and merge", the only method `main` allows, always creates new commit hashes, so `main` would have commits that `dev` doesn't, and the next release PR would be behind `main`. With a fast-forward, `main` and `dev` are the same commit.

## Where the rules are enforced

| Rule                                | Defined in                                                                                                     | Enforced by                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| PRs only, no force-push or deletion | The `dev` and `main` rulesets, under repository settings                                                       | GitHub, with no bypass for admins                            |
| Sessions force-push only their PR   | [`.claude/settings.json`](.claude/settings.json) and [`guard-force-push.mts`](scripts/guard-force-push.mts)    | Claude Code, which runs the hook before every `git` command  |
| Checks pass; `main` PRs up to date  | The same rulesets, as required checks; `main` has CodeQL's code scanning rule instead of its checks            | GitHub, with no bypass for admins                            |
| Squash into `dev`, rebase `main`    | Repository merge settings and the same rulesets                                                                | GitHub                                                       |
| Allowed source, open issue          | [`pr-rules.yml`](.github/workflows/pr-rules.yml)                                                               | GitHub, as the required `PR rules` check                     |
| Only the maintainer merges          | The repository's collaborators: the maintainer is the only one                                                 | GitHub, as nobody else has write access                      |
| Only the owner publishes            | The package's owners on npm; later the Release workflow ([#34](https://github.com/jEnbuska/yielded/issues/34)) | npm, and later the workflow's owner check                    |
| No secrets in pushed commits        | Secret scanning with push protection, under repository settings                                                | GitHub, which refuses a push that contains a detected secret |
