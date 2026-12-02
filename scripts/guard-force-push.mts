/**
 * Claude Code `PreToolUse` hook on `Bash`, set up in `.claude/settings.json`.
 * That file lets a session run `git push --force-with-lease` without asking,
 * so that it can push its own PR's branch after a rebase (#215). This hook
 * makes sure such a push can't do anything else.
 *
 * It reads the hook's JSON input from stdin. When the command is a `git push`
 * that can overwrite or delete what's on GitHub (`--force`, `-f`,
 * `--force-with-lease`, `--force-if-includes`, `+` or `:` refspecs,
 * `--delete`, `--mirror`, `--prune`), it denies it unless all of these hold:
 *
 * - The command is a plain `git push`, on its own: no `cd`, `&&`, `;`, pipe,
 *   redirection, variable, `git -C` or other global option, which could make
 *   it push from another checkout or branch than the one the checks below
 *   look at, the hook input's `cwd`. A worktree session can't `cd` into
 *   another session's worktree for good: it's outside its working
 *   directories.
 * - It forces only with `--force-with-lease`, never `--force`, and pushes only
 *   the current branch to `origin`: no other refspec, `--all`, `--tags`, or
 *   push configuration that would push more.
 * - The current branch isn't `dev` or `main`, and has an open PR in this
 *   repository.
 * - After `git fetch` of the PR's base, `origin/<base>` is an ancestor of
 *   `HEAD`, so the branch was rebased onto its base. Only the base is fetched,
 *   so the lease still compares against the branch as this checkout last saw
 *   it.
 *
 * A denial says which check failed. Anything else it lets through without a
 * decision, so Claude Code's own permission rules decide. Run it by hand with
 * `echo '{"cwd":"…","tool_input":{"command":"git push --force-with-lease"}}' |
 * node scripts/guard-force-push.mts`; tests/scripts/guard-force-push.test.ts
 * has every case.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

type HookInput = { cwd?: string; tool_input?: { command?: unknown } };

type PullRequest = {
  state: string;
  baseRefName: string;
  headRefName: string;
  isCrossRepository: boolean;
};

const protectedBranches = new Set(["dev", "main"]);

/** The options a force-push may have besides `--force-with-lease[=…]`. */
const allowedOptions = new Set([
  "--force-with-lease",
  "--force-if-includes",
  "-u",
  "--set-upstream",
  "-q",
  "--quiet",
  "-v",
  "--verbose",
  "-n",
  "--dry-run",
]);

/** Commands that run the rest of their arguments as another command. */
const wrappers = new Set([
  "builtin",
  "command",
  "env",
  "exec",
  "nice",
  "nohup",
  "sudo",
  "time",
]);

/** Git's global options that take the next word as their value. */
const globalOptionsWithValue = new Set([
  "-C",
  "-c",
  "--config-env",
  "--exec-path",
  "--git-dir",
  "--namespace",
  "--super-prefix",
  "--work-tree",
]);

const howTo =
  "A session may force-push only its own PR's branch, from its own checkout: " +
  "`git fetch origin`, `git rebase origin/<base>`, run the checks, then a " +
  "plain `git push --force-with-lease` on its own (CLAUDE.md, " +
  '"Branches, commits and PRs"). Never --force, and never force a push that ' +
  "was rejected.";

function deny(reason: string): never {
  const output = {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: `Force-push blocked by scripts/guard-force-push.mts: ${reason}\n\n${howTo}`,
    },
  };
  process.stdout.write(JSON.stringify(output));
  process.exit(0);
}

type Lexed = { segments: string[][]; plain: boolean };

/**
 * Splits a shell command into the words of each simple command, the way bash
 * would before running it. `plain` is false when the command has anything
 * besides one simple command with literal words: an operator, redirection,
 * subshell, expansion or substitution. Returns undefined for a quote that
 * isn't closed.
 */
function lex(command: string): Lexed | undefined {
  const segments: string[][] = [];
  let words: string[] = [];
  let word: string | undefined;
  let plain = true;

  const endWord = () => {
    if (word !== undefined) words.push(word);
    word = undefined;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) segments.push(words);
    words = [];
  };

  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === " " || c === "\t") {
      endWord();
    } else if ("\n;&|()<>".includes(c)) {
      endSegment();
      plain = false;
    } else if (c === "#" && word === undefined) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i++;
    } else if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end === -1) return undefined;
      word = (word ?? "") + command.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      let value = "";
      for (i++; i < command.length && command[i] !== '"'; i++) {
        const d = command[i]!;
        if (d === "$" || d === "`") plain = false;
        if (d === "\\" && '"\\$`\n'.includes(command[i + 1] ?? "")) i++;
        value += command[i];
      }
      if (i >= command.length) return undefined;
      word = (word ?? "") + value;
    } else if (c === "\\") {
      i++;
      if (command[i] !== "\n") word = (word ?? "") + (command[i] ?? "");
    } else {
      if (c === "$" || c === "`" || c === "{" || c === "}") plain = false;
      word = (word ?? "") + c;
    }
  }
  endSegment();
  if (segments.length !== 1) plain = false;
  return { segments, plain };
}

/**
 * The arguments after `push` if these words run `git push`, and whether
 * anything comes before `git` (a variable, a wrapper such as `env`) or
 * between `git` and `push` (a global option such as `-C`).
 */
function gitPush(words: string[]) {
  let i = 0;
  let wrapped = false;
  for (; i < words.length; i++) {
    const w = words[i]!;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || wrappers.has(w)) wrapped = true;
    else if (!(wrapped && w.startsWith("-"))) break;
  }
  if (basename(words[i] ?? "") !== "git") return undefined;
  for (i++; i < words.length && words[i]!.startsWith("-"); i++) {
    wrapped = true;
    if (globalOptionsWithValue.has(words[i]!)) i++;
  }
  if (words[i] !== "push") return undefined;
  return { args: words.slice(i + 1), wrapped };
}

/** Whether `git push` with these arguments can overwrite or delete a ref. */
function canRewrite(args: string[]) {
  return args.some(
    (a) =>
      a.startsWith("--force") ||
      a === "--delete" ||
      a === "--mirror" ||
      a === "--prune" ||
      /^-[A-Za-z]*[fd]/.test(a) ||
      a.startsWith("+") ||
      a.startsWith(":"),
  );
}

function git(cwd: string, args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function gitSucceeds(cwd: string, args: string[]) {
  return spawnSync("git", args, { cwd, stdio: "ignore" }).status === 0;
}

/** Whether a refspec's side names `branch`. */
function namesBranch(ref: string, branch: string) {
  return ref === branch || ref === `refs/heads/${branch}`;
}

function checkPush(cwd: string, args: string[]) {
  const positionals: string[] = [];
  let leaseRef: string | undefined;
  for (const arg of args) {
    if (arg.startsWith("--force-with-lease=")) {
      leaseRef = arg.slice("--force-with-lease=".length).split(":")[0];
    } else if (arg.startsWith("-")) {
      if (!allowedOptions.has(arg)) {
        deny(
          /^--force($|=)|^-[A-Za-z]*f/.test(arg)
            ? `\`${arg}\` forces the push without a lease. Use --force-with-lease.`
            : `a force-push may not use \`${arg}\`.`,
        );
      }
    } else {
      positionals.push(arg);
    }
  }
  if (!args.some((a) => a.startsWith("--force-with-lease"))) {
    deny("a force-push needs --force-with-lease.");
  }
  const [remote, refspec, ...more] = positionals;
  if (more.length > 0) deny("it pushes more than one refspec.");
  if (remote !== undefined && remote !== "origin") {
    deny(`it pushes to \`${remote}\`, not \`origin\`.`);
  }

  if (!gitSucceeds(cwd, ["symbolic-ref", "--quiet", "HEAD"])) {
    deny("HEAD is detached, so there's no branch of a PR to push.");
  }
  const branch = git(cwd, ["symbolic-ref", "--short", "HEAD"]);
  if (protectedBranches.has(branch)) {
    deny(`the current branch is \`${branch}\`, which is never force-pushed.`);
  }
  if (leaseRef !== undefined && !namesBranch(leaseRef, branch)) {
    deny(
      `its lease is on \`${leaseRef}\`, not the current branch \`${branch}\`.`,
    );
  }

  if (refspec !== undefined) {
    const [src, dst = src, ...rest] = refspec.split(":");
    const ownSource = src === "HEAD" || namesBranch(src!, branch);
    if (rest.length > 0 || !ownSource || !namesBranch(dst!, branch)) {
      deny(`it pushes \`${refspec}\`, not the current branch \`${branch}\`.`);
    }
  } else {
    // Without a refspec, git's configuration decides what's pushed. Allow
    // only the configurations that push the current branch alone.
    const config = (key: string) =>
      spawnSync("git", ["config", "--get-all", key], {
        cwd,
        encoding: "utf8",
      }).stdout.trim();
    if (config("remote.origin.push") !== "" || config("remote.origin.mirror")) {
      deny(
        "`remote.origin.push` or `remote.origin.mirror` is set, so the push could push more than the current branch.",
      );
    }
    if (config("push.default") === "matching") {
      deny(
        "`push.default` is `matching`, so the push would push every branch.",
      );
    }
    let destination = "";
    try {
      destination = git(cwd, [
        "rev-parse",
        "--abbrev-ref",
        "--symbolic-full-name",
        "@{push}",
      ]);
    } catch {
      deny(
        `\`${branch}\` has no branch to push to. Its first push is a plain \`git push -u origin ${branch}\`.`,
      );
    }
    if (destination !== `origin/${branch}`) {
      deny(
        `it would push \`${branch}\` to \`${destination}\`, not to \`origin/${branch}\`.`,
      );
    }
  }

  let pr: PullRequest;
  try {
    pr = JSON.parse(
      execFileSync(
        "gh",
        [
          "pr",
          "view",
          branch,
          "--json",
          "state,baseRefName,headRefName,isCrossRepository",
        ],
        { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ),
    ) as PullRequest;
  } catch {
    deny(`\`${branch}\` has no open PR (\`gh pr view ${branch}\` found none).`);
  }
  if (
    pr.state !== "OPEN" ||
    pr.headRefName !== branch ||
    pr.isCrossRepository
  ) {
    deny(`\`${branch}\` has no open PR from this repository.`);
  }

  const base = pr.baseRefName;
  try {
    git(cwd, [
      "fetch",
      "--quiet",
      "origin",
      `+refs/heads/${base}:refs/remotes/origin/${base}`,
    ]);
  } catch (error) {
    deny(`\`git fetch origin ${base}\` failed: ${String(error)}`);
  }
  if (
    !gitSucceeds(cwd, [
      "merge-base",
      "--is-ancestor",
      `refs/remotes/origin/${base}`,
      "HEAD",
    ])
  ) {
    deny(
      `\`origin/${base}\`, the PR's base, isn't an ancestor of HEAD. Rebase onto it first: \`git rebase origin/${base}\`.`,
    );
  }
}

const input = JSON.parse(readFileSync(0, "utf8")) as HookInput;
const command = input.tool_input?.command;
if (typeof command === "string" && command.includes("push")) {
  const lexed = lex(command);
  if (lexed === undefined) {
    deny("the command's quotes don't close, so it can't be checked.");
  }
  const pushes = lexed.segments
    .map(gitPush)
    .filter((push) => push !== undefined && canRewrite(push.args));
  if (pushes.length > 0) {
    if (!lexed.plain || pushes[0]!.wrapped) {
      deny(
        "the force-push isn't a plain `git push` on its own. Run it without `cd`, `&&`, `;`, pipes, redirections, variables or `git -C`.",
      );
    }
    try {
      checkPush(input.cwd ?? process.cwd(), pushes[0]!.args);
    } catch (error) {
      deny(`checking the push failed: ${String(error)}`);
    }
  }
}
