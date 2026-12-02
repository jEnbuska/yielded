/**
 * Tests for scripts/guard-force-push.mts, the `PreToolUse` hook that guards
 * the `git push --force-with-lease` allow rule in .claude/settings.json. Each
 * test pipes the hook's JSON input into the script, as Claude Code does, in a
 * clone of a local bare repository. A fake `gh` on PATH answers
 * `gh pr view` with the PR given in `FAKE_GH_PR`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

// Each test runs git and the hook as child processes, many times over
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const root = resolve(import.meta.dirname, "../..");
const script = join(root, "scripts/guard-force-push.mts");
const branch = "42-feature";

const openPr = {
  state: "OPEN",
  baseRefName: "dev",
  headRefName: branch,
  isCrossRepository: false,
};

let dir: string;
let work: string;
let other: string;
let bin: string;

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function commit(cwd: string, file: string) {
  writeFileSync(join(cwd, file), file);
  git(cwd, "add", file);
  git(cwd, "commit", "--quiet", "-m", file);
}

function clone(name: string) {
  const path = join(dir, name);
  git(dir, "clone", "--quiet", join(dir, "origin.git"), path);
  git(path, "config", "user.name", "Test");
  git(path, "config", "user.email", "test@example.com");
  return path;
}

/**
 * Runs the hook on `command` in `cwd`, with `gh pr view` finding `pr` (none
 * for null), and returns its denial, if any.
 */
function hook(command: string, { cwd = work, pr = openPr as unknown } = {}) {
  const result = spawnSync(process.execPath, [script], {
    input: JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command },
      cwd,
    }),
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      FAKE_GH_PR: pr === null ? "" : JSON.stringify(pr),
    },
  });
  expect({ status: result.status, stderr: result.stderr }).toMatchObject({
    status: 0,
  });
  if (result.stdout === "") return undefined;
  const output = JSON.parse(result.stdout);
  expect(output.hookSpecificOutput.hookEventName).toBe("PreToolUse");
  expect(output.hookSpecificOutput.permissionDecision).toBe("deny");
  return output.hookSpecificOutput.permissionDecisionReason as string;
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "guard-force-push-"));
  bin = join(dir, "bin");
  mkdirSync(bin);
  const gh = join(bin, "gh");
  writeFileSync(
    gh,
    [
      `#!${process.execPath}`,
      'if (!process.env.FAKE_GH_PR) { console.error("no pull requests found"); process.exit(1); }',
      "process.stdout.write(process.env.FAKE_GH_PR);",
    ].join("\n"),
  );
  chmodSync(gh, 0o755);

  git(dir, "init", "--quiet", "--bare", "--initial-branch=dev", "origin.git");
  other = clone("other");
  commit(other, "base");
  git(other, "push", "--quiet", "origin", "dev", "dev:main");
  work = clone("work");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  // `work` on its own PR's branch, rebased onto the latest dev and pushed
  git(other, "fetch", "--quiet", "origin");
  git(work, "fetch", "--quiet", "origin");
  git(work, "checkout", "--quiet", "-B", branch, "origin/dev");
  commit(work, `change-${Date.now()}`);
  git(work, "push", "--quiet", "--force", "-u", "origin", branch);
});

describe("allows", () => {
  test("a plain push of the session's own PR branch", () => {
    expect(hook("git push --force-with-lease")).toBeUndefined();
  });

  test("the branch named explicitly", () => {
    for (const command of [
      `git push --force-with-lease origin ${branch}`,
      `git push --force-with-lease origin HEAD:${branch}`,
      `git push --force-with-lease=${branch} origin HEAD:refs/heads/${branch}`,
      `git push --force-with-lease --force-if-includes -u origin ${branch}`,
    ]) {
      expect({ command, denial: hook(command) }).toEqual({
        command,
        denial: undefined,
      });
    }
  });

  test("commands that don't force-push, without checking anything", () => {
    for (const command of [
      "git status",
      "git push",
      `git push -u origin ${branch}`,
      "git log --grep=push",
      'grep -n "git push --force" CLAUDE.md',
    ]) {
      expect({ command, denial: hook(command, { pr: null }) }).toEqual({
        command,
        denial: undefined,
      });
    }
  });
});

describe("denies", () => {
  test("--force, -f and + refspecs", () => {
    expect(hook("git push --force")).toMatch(/`--force` forces the push/);
    expect(hook("git push -f")).toMatch(/`-f` forces the push/);
    expect(hook("git push -fu origin HEAD")).toMatch(/`-fu` forces/);
    expect(hook("git push --force-with-lease --force")).toMatch(
      /`--force` forces/,
    );
    expect(hook(`git push origin +${branch}`)).toMatch(
      /needs --force-with-lease/,
    );
    expect(hook(`git push --force-with-lease origin +${branch}`)).toMatch(
      /pushes `\+42-feature`, not the current branch/,
    );
  });

  test("another branch", () => {
    expect(hook("git push --force-with-lease origin 43-other")).toMatch(
      /pushes `43-other`, not the current branch `42-feature`/,
    );
    expect(hook("git push --force-with-lease origin HEAD:43-other")).toMatch(
      /pushes `HEAD:43-other`/,
    );
    expect(
      hook("git push --force-with-lease origin 43-other:42-feature"),
    ).toMatch(/pushes `43-other:42-feature`/);
    expect(
      hook("git push --force-with-lease origin 42-feature 43-other"),
    ).toMatch(/more than one refspec/);
    expect(hook("git push --force-with-lease=43-other")).toMatch(
      /lease is on `43-other`/,
    );
    expect(hook("git push --force-with-lease fork")).toMatch(
      /pushes to `fork`, not `origin`/,
    );
  });

  test("more than one branch", () => {
    for (const flag of ["--all", "--mirror", "--tags", "--delete", "--prune"]) {
      expect({
        flag,
        denial: hook(`git push --force-with-lease ${flag}`),
      }).toMatchObject({
        denial: expect.stringMatching(new RegExp(`may not use \`${flag}\``)),
      });
    }
    expect(hook(`git push origin :${branch}`)).toMatch(
      /needs --force-with-lease/,
    );
  });

  test("push configuration that pushes more than the current branch", () => {
    git(work, "config", "remote.origin.push", "+refs/heads/*:refs/heads/*");
    expect(hook("git push --force-with-lease")).toMatch(/`remote.origin.push`/);
    git(work, "config", "--unset-all", "remote.origin.push");
    git(work, "config", "push.default", "matching");
    expect(hook("git push --force-with-lease")).toMatch(/`matching`/);
    git(work, "config", "--unset", "push.default");
    git(work, "branch", "--quiet", "--set-upstream-to", "origin/dev");
    git(work, "config", "push.default", "upstream");
    expect(hook("git push --force-with-lease")).toMatch(
      /would push `42-feature` to `origin\/dev`/,
    );
    git(work, "config", "--unset", "push.default");
  });

  test("dev and main", () => {
    for (const protectedBranch of ["dev", "main"]) {
      git(work, "checkout", "--quiet", "-B", protectedBranch, "origin/dev");
      const denial = hook("git push --force-with-lease", {
        pr: { ...openPr, headRefName: protectedBranch },
      });
      expect(denial).toMatch(
        new RegExp(`current branch is \`${protectedBranch}\``),
      );
    }
  });

  test("a detached HEAD", () => {
    git(work, "checkout", "--quiet", "--detach");
    expect(hook("git push --force-with-lease origin HEAD:42-feature")).toMatch(
      /HEAD is detached/,
    );
  });

  test("a branch with no open PR from this repository", () => {
    expect(hook("git push --force-with-lease", { pr: null })).toMatch(
      /`42-feature` has no open PR/,
    );
    for (const pr of [
      { ...openPr, state: "MERGED" },
      { ...openPr, state: "CLOSED" },
      { ...openPr, isCrossRepository: true },
      { ...openPr, headRefName: "43-other" },
    ]) {
      expect(hook("git push --force-with-lease", { pr })).toMatch(
        /no open PR from this repository/,
      );
    }
  });

  test("a branch behind its base, after fetching the base", () => {
    // dev moves on GitHub, and this checkout hasn't fetched it yet
    commit(other, `dev-${Date.now()}`);
    git(other, "push", "--quiet", "origin", "dev");
    expect(git(work, "merge-base", "--is-ancestor", "origin/dev", "HEAD")).toBe(
      "",
    );
    expect(hook("git push --force-with-lease")).toMatch(
      /`origin\/dev`, the PR's base, isn't an ancestor of HEAD/,
    );
    git(work, "rebase", "--quiet", "origin/dev");
    expect(hook("git push --force-with-lease")).toBeUndefined();
  });

  test("a stacked PR behind the PR below it", () => {
    const pr = { ...openPr, baseRefName: "41-below" };
    commit(other, `below-${Date.now()}`);
    git(other, "push", "--quiet", "--force", "origin", "HEAD:41-below");
    expect(hook("git push --force-with-lease", { pr })).toMatch(
      /`origin\/41-below`, the PR's base, isn't an ancestor/,
    );
  });

  test("a force-push that isn't a plain command on its own", () => {
    for (const command of [
      "cd ../other && git push --force-with-lease",
      "git checkout dev; git push --force-with-lease",
      "git push --force-with-lease 2>&1 | tail -5",
      "git push --force-with-lease > out.txt",
      "(git push --force-with-lease)",
      "git push --force-with-lease origin $BRANCH",
      'git push --force-with-lease origin "$(git branch --show-current)"',
      "git -C ../other push --force-with-lease",
      "git -c remote.origin.mirror=true push --force-with-lease",
      "GIT_DIR=../other/.git git push --force-with-lease",
      "env GIT_DIR=../other/.git git push --force-with-lease",
      "command git push --force-with-lease",
      "git push --force-with-lease\ngit push --force",
    ]) {
      expect({ command, denial: hook(command) }).toMatchObject({
        denial: expect.stringMatching(/isn't a plain `git push`/),
      });
    }
  });

  test("a command whose quotes don't close", () => {
    expect(hook("git push --force-with-lease 'origin")).toMatch(
      /quotes don't close/,
    );
  });
});

test("the allow rule names only the plain --force-with-lease push", () => {
  const settings = JSON.parse(
    readFileSync(join(root, ".claude/settings.json"), "utf8"),
  );
  // An allow rule without `*` matches only that exact command, so `--force`,
  // other refspecs and compound commands still need the user's OK, and the
  // hook checks every git command before the rule is used.
  expect(settings.permissions.allow).toEqual([
    "Bash(git push --force-with-lease)",
  ]);
  const [entry] = settings.hooks.PreToolUse;
  expect(entry.matcher).toBe("Bash");
  expect(entry.hooks[0].if).toBe("Bash(git *)");
  expect(entry.hooks[0].onFailure).toBe("block");
  expect(entry.hooks[0].command).toContain("scripts/guard-force-push.mts");
});
