/**
 * The changelog's ticket files (#217). A ticket whose change users can notice
 * writes its entries to `changes/<ticket>.md` instead of `CHANGELOG.md`, so
 * PRs never conflict on the changelog. `changes/README.md` describes the
 * format. Run with `pnpm changelog <command>`:
 *
 * - `check`: every file in `changes/` is named after an existing issue (not a
 *   PR) and has only valid sections and list items, and `CHANGELOG.md` has no
 *   `## [Unreleased]` section. CI runs it. It asks GitHub with `gh api`.
 * - `release <version> [<date>]`: adds the entries of every ticket file to
 *   `CHANGELOG.md` under `## [<version>] - <date>` (today, UTC, by default),
 *   grouped by section with BREAKING entries first, and deletes the files.
 *   Run when preparing the release PR from `dev` into `main`.
 *
 * tests/scripts/changelog.test.ts tests the functions this file exports.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

/** Keep a Changelog's sections, in the order a release lists them. */
const sections = [
  "Added",
  "Changed",
  "Deprecated",
  "Removed",
  "Fixed",
  "Security",
] as const;

type Section = (typeof sections)[number];

type Entry = {
  ticket: number;
  section: Section;
  breaking: boolean;
  /** The list item's lines, the first starting with `- `. */
  lines: string[];
};

/** Files in `changes/` that aren't ticket files. */
const ignoredFiles = new Set(["README.md"]);

const ticketFileName = /^([1-9]\d*)\.md$/;

/**
 * Reads a ticket file's entries. Throws, naming the file and line, if the
 * file has anything but `### <Section>` headings and list items under them.
 */
export function parseTicketFile(fileName: string, text: string): Entry[] {
  const match = ticketFileName.exec(fileName);
  if (!match) {
    throw new Error(
      `${fileName}: a ticket file is named after its ticket number, for example 39.md`,
    );
  }
  const ticket = Number(match[1]);
  const entries: Entry[] = [];
  let section: Section | undefined;
  let entry: Entry | undefined;

  text.split("\n").forEach((line, index) => {
    const where = `${fileName}:${index + 1}`;
    const heading = /^#+\s*(.*?)\s*$/.exec(line);
    if (heading) {
      const name = heading[1] as Section;
      if (!line.startsWith("### ") || !sections.includes(name)) {
        throw new Error(
          `${where}: headings are "### " and one of ${sections.join(", ")}, not "${line}"`,
        );
      }
      section = name;
      entry = undefined;
    } else if (line.startsWith("- ")) {
      if (!section) {
        throw new Error(`${where}: an entry needs a "### <Section>" above it`);
      }
      entry = {
        ticket,
        section,
        breaking: line.startsWith("- **BREAKING"),
        lines: [line],
      };
      entries.push(entry);
    } else if (line.trim() === "") {
      entry?.lines.push(line);
    } else if (/^\s/.test(line) && entry) {
      entry.lines.push(line);
    } else {
      throw new Error(
        `${where}: only "### <Section>" headings and "- " list items (with indented lines under them) are allowed`,
      );
    }
  });

  for (const each of entries) {
    while (each.lines.at(-1)?.trim() === "") each.lines.pop();
  }
  if (entries.length === 0) {
    throw new Error(`${fileName}: has no entries`);
  }
  return entries;
}

/**
 * The Markdown for a release: `## [<version>] - <date>`, then each section
 * with entries, BREAKING entries first, then by ticket number.
 */
function renderRelease(
  version: string,
  date: string,
  entries: Entry[],
): string {
  const out = [`## [${version}] - ${date}`];
  for (const section of sections) {
    const inSection = entries
      .filter((entry) => entry.section === section)
      .sort(
        (a, b) =>
          Number(b.breaking) - Number(a.breaking) || a.ticket - b.ticket,
      );
    if (inSection.length === 0) continue;
    out.push("", `### ${section}`, "");
    for (const entry of inSection) out.push(...entry.lines);
  }
  return `${out.join("\n")}\n`;
}

/**
 * `changelog` with `text`, a release, inserted above its first version
 * heading, or at its end if it has none.
 */
function insertRelease(changelog: string, text: string): string {
  const first = changelog.search(/^## \[/m);
  if (first === -1) return `${changelog.trimEnd()}\n\n${text}`;
  return `${changelog.slice(0, first)}${text}\n${changelog.slice(first)}`;
}

/** The ticket files in `dir`, by name; none if `dir` doesn't exist. */
export function readTicketFiles(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  if (!existsSync(dir)) return files;
  for (const name of readdirSync(dir).sort()) {
    if (ignoredFiles.has(name)) continue;
    files.set(name, readFileSync(join(dir, name), "utf8"));
  }
  return files;
}

/**
 * Every problem with the ticket files and `CHANGELOG.md`, one message each.
 * `issueKind` says whether a number is an issue, a PR, or neither.
 */
export function check(
  files: Map<string, string>,
  changelog: string,
  issueKind: (ticket: number) => "issue" | "pull request" | "missing",
): string[] {
  const problems: string[] = [];
  if (/^## \[Unreleased\]/im.test(changelog)) {
    problems.push(
      "CHANGELOG.md: has an [Unreleased] section; write the entries to changes/<ticket>.md instead",
    );
  }
  for (const [name, text] of files) {
    try {
      const [{ ticket }] = parseTicketFile(name, text) as [Entry];
      const kind = issueKind(ticket);
      if (kind !== "issue") {
        problems.push(
          `${name}: #${ticket} is ${kind === "missing" ? "not an issue in this repository" : "a pull request"}; name the file after the ticket`,
        );
      }
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  return problems;
}

/**
 * Adds the ticket files' entries to `changelogPath` under the version, and
 * deletes the files. Changes nothing if a file is invalid, there are no
 * entries, or the version is already there.
 */
export function release(
  dir: string,
  changelogPath: string,
  version: string,
  date: string,
): void {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(
      `"${version}" isn't a version such as 2.2.0 or 3.0.0-beta.0`,
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`"${date}" isn't a date such as 2026-12-02`);
  }
  const changelog = readFileSync(changelogPath, "utf8");
  if (changelog.includes(`## [${version}]`)) {
    throw new Error(`CHANGELOG.md already has ${version}`);
  }
  const files = readTicketFiles(dir);
  const entries = [...files].flatMap(([name, text]) =>
    parseTicketFile(name, text),
  );
  if (entries.length === 0) {
    throw new Error(`No ticket files in ${dir}: nothing to release`);
  }
  writeFileSync(
    changelogPath,
    insertRelease(changelog, renderRelease(version, date, entries)),
  );
  for (const name of files.keys()) rmSync(join(dir, name));
}

function issueKindOnGitHub(ticket: number) {
  try {
    const isPr = execFileSync(
      "gh",
      [
        "api",
        `repos/{owner}/{repo}/issues/${ticket}`,
        "--jq",
        ".pull_request != null",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
    return isPr === "true" ? "pull request" : "issue";
  } catch (error) {
    if (String((error as { stderr?: unknown }).stderr).includes("HTTP 404")) {
      return "missing";
    }
    throw error;
  }
}

function main(args: string[]) {
  const root = resolve(import.meta.dirname, "..");
  const dir = join(root, "changes");
  const changelogPath = join(root, "CHANGELOG.md");
  const [command, version, date] = args;

  if (command === "check") {
    const problems = check(
      readTicketFiles(dir),
      readFileSync(changelogPath, "utf8"),
      issueKindOnGitHub,
    );
    if (problems.length > 0) {
      console.error("Problems with the changelog's ticket files in changes/:");
      for (const problem of problems) console.error(`- ${problem}`);
      console.error("The format is in changes/README.md.");
      process.exit(1);
    }
    console.log("The changelog's ticket files are valid.");
  } else if (command === "release" && version) {
    release(
      dir,
      changelogPath,
      version,
      date ?? new Date().toISOString().slice(0, 10),
    );
    console.log(
      `Added ${version} to CHANGELOG.md and deleted the ticket files.`,
    );
  } else {
    console.error(
      "Usage: pnpm changelog check | pnpm changelog release <version> [<date>]",
    );
    process.exit(1);
  }
}

// Only when run, not when the tests import it
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv.slice(2));
}
