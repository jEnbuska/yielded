# CI, workflows and repository settings

Rules for `.github/`, on top of the root [CLAUDE.md](../CLAUDE.md), which has what a session does about a CI failure, an audit finding or a CodeQL alert on its PR.

## CI

CI (`.github/workflows/ci.yml`) has four jobs:

- **`Lint, format, typecheck & build`**: `pnpm lint`, `pnpm knip`, `pnpm format:check`, `pnpm typecheck`, `pnpm changelog check` (the files in `changes/` are named after existing issues and have valid sections; it reads issues with the job's token, hence the job's `issues: read`) and `pnpm build`, and on PRs into `main` the dependency check last.
- **`Test (Node 22)`, `(24)` and `(26)`**: `pnpm test:all`, every test including the scripts' and stress tests that `pnpm test` leaves out, on each major Node.js version the library supports.
- **`Node example (22)`, `(24)` and `(26)`**: builds the library with the Node.js in `.nvmrc`, then runs `examples/node-ts`'s `smoke-test` script with the matrix version.
- **`Browser example (chromium)`, `(firefox)` and `(webkit)`**: `examples/react-vite`'s Playwright tests, one browser per job.

Both Node.js matrices are every major version `engines` (`>=22`) allows; keep them in step with it. The library calls the Iterator helpers and `Promise.withResolvers` directly, with no polyfills, so don't add a version that lacks them.

What runs when:

- Every job runs on every PR, on pushes to `main` and `dev`, and on manual runs (`workflow_dispatch`). A new push to the same branch or PR cancels the run it makes outdated.
- Don't skip a job, or a matrix job's steps, by the changed files: the whole run takes a few minutes, and a job that always runs can't leave a required check waiting. A skipped matrix job would report one check under its unexpanded name, such as `Browser example (${{ matrix.browser }})`, so the required `Browser example (chromium)` would wait forever.
- The dependency check is one `pnpm audit --audit-level=high` step, run only on PRs into `main`, so a finding of high severity or worse blocks the release. It runs even after an earlier step fails. PRs into `dev` skip it: the package has no runtime dependencies, so nothing it audits reaches users, and Dependabot alerts flag new advisories in `pnpm-lock.yaml` between releases.
- The browser job runs in Playwright's container image (`mcr.microsoft.com/playwright`), which has the browsers and their system packages, so nothing runs `apt`. The image is pinned by digest with its tag in a comment, and must be the same version as `@playwright/test` in `pnpm-lock.yaml`, or Playwright fails with "Executable doesn't exist": updating Playwright means updating the image in the same PR.
- Dependabot (`.github/dependabot.yml`) only keeps the actions current, in one weekly PR into `dev`, with a 7-day cooldown. Keep every action pinned to a commit SHA with its `# vX.Y.Z` comment, which is what Dependabot updates. npm dependencies are watched by Dependabot alerts and the release's `pnpm audit`, and updated by hand, in a PR that links an issue.
- CodeQL code scanning runs as GitHub's default setup (turned on in the repository's settings, so there's no workflow file), on PRs into `dev` and `main`, pushes to them and weekly, for TypeScript/JavaScript and the workflows. On `dev`, its check runs are required checks: the `Analyze (javascript-typescript)` and `Analyze (actions)` jobs, and `CodeQL`, which fails on new alerts. `dev` doesn't use the code scanning rule, which kept auto-merge from firing (#250). `main`'s ruleset still has it, and it blocks a merge on an alert of High or above, or an error.
- A new CI job has to be added as a required check in the `dev` and `main` rulesets, with the user's OK.

## Workflows

- Workflows declare top-level `permissions: contents: read` and grant write scopes only on the job that needs them.
- Pass PR and issue data (body, title, branch names) to scripts through `env:`, never as `${{ }}` inside `run:`.
- Pin actions to a commit SHA with the version in a comment.
- `pr-rules.yml` uses `pull_request_target`, so its code comes from `dev` and a PR can't change the check that judges it. It must never check out or run the PR's code.
- `pr-rules.yml` requires a PR that closes an open issue labeled `bug` to have a "Reproduction" section (a Markdown heading) with a link to a commit and a link to an Actions run in this repository: the bug's tests-only commit and its failing CI run (the root's "Branches, commits and PRs"). It looks up the section's first commit link and first run link with the job's token (`contents: read`, `actions: read`), and fails unless the run is CI's (`ci.yml`) run on that commit, its conclusion is `failure` (so it has finished: a cancelled or running one fails the check), no job failed in it but `Test (...)`, and the commit changes nothing under `src/` except `*.test.ts` files. It can't tell whether the fix was committed after the run finished, since commit times prove nothing. A draft passes without the links or with wrong ones, with a notice, since the run fails only after the PR opens; the check reruns on `ready_for_review` and `converted_to_draft`, so a PR fails it once it's marked ready without them.

## Repository settings

These are set in GitHub, not in files. They're listed here so a change to the workflows can be checked against them, and CONTRIBUTING.md's "Where the rules are enforced" explains them. Sessions change them only when the user asks.

- Default branch `dev`. Merge method: "Rebase and merge" only; merged branches are deleted.
- Rulesets `dev` and `main`, with no bypass: no deletion, no force-push, linear history, changes only through PRs (rebase), and the required checks `Lint, format, typecheck & build`, `Test (Node 22)`, `(24)`, `(26)`, `Node example (22)`, `(24)`, `(26)`, `Browser example (chromium)`, `(firefox)`, `(webkit)` and `PR rules`.
  - `dev` also requires CodeQL's `Analyze (javascript-typescript)`, `Analyze (actions)` and `CodeQL` checks. It doesn't require a PR to be up to date, so a PR into `dev` that's only behind can merge.
  - `main` has the code scanning rule (CodeQL) instead of those checks, and requires a PR to be up to date with it before merging.
- Secret scanning with push protection, Dependabot alerts, private vulnerability reporting and CodeQL default setup are on.
