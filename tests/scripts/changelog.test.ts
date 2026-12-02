/**
 * Tests for scripts/changelog.mts, which checks the changelog's ticket files
 * in changes/ and gathers them into CHANGELOG.md on release. Each test works
 * in a temporary directory with its own changes/ and CHANGELOG.md.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  check,
  parseTicketFile,
  readTicketFiles,
  release,
} from "../../scripts/changelog.mts";

const header = `# Changelog

Intro.

`;

const previous = `## [2.1.0] - 2026-02-22

### Fixed

- An old fix
`;

let dir: string;
let changes: string;
let changelog: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "changelog-test-"));
  changes = join(dir, "changes");
  changelog = join(dir, "CHANGELOG.md");
  mkdirSync(changes);
  writeFileSync(join(changes, "README.md"), "# How to write these\n");
  writeFileSync(changelog, header + previous);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function writeChanges(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(changes, name), text);
  }
}

describe("parseTicketFile", () => {
  test("reads each list item with its section, ticket and BREAKING mark", () => {
    const entries = parseTicketFile(
      "39.md",
      `### Changed

- **BREAKING: something** changed. Migrate by doing this.
- A plain change

### Fixed

- A fix
`,
    );
    expect(entries).toEqual([
      {
        ticket: 39,
        section: "Changed",
        breaking: true,
        lines: ["- **BREAKING: something** changed. Migrate by doing this."],
      },
      {
        ticket: 39,
        section: "Changed",
        breaking: false,
        lines: ["- A plain change"],
      },
      { ticket: 39, section: "Fixed", breaking: false, lines: ["- A fix"] },
    ]);
  });

  test("keeps indented lines, such as a nested list, with their entry", () => {
    const [entry] = parseTicketFile(
      "7.md",
      "### Added\n\n- Examples:\n  - one\n\n  - two\n\n",
    );
    expect(entry?.lines).toEqual(["- Examples:", "  - one", "", "  - two"]);
  });

  test.each([
    ["PR-141.md", "### Fixed\n\n- x\n", /named after its ticket number/],
    ["039.md", "### Fixed\n\n- x\n", /named after its ticket number/],
    ["39.txt", "### Fixed\n\n- x\n", /named after its ticket number/],
    ["39.md", "### Fixes\n\n- x\n", /39.md:1: headings are/],
    ["39.md", "## Fixed\n\n- x\n", /39.md:1: headings are/],
    ["39.md", "- x\n", /39.md:1: an entry needs/],
    ["39.md", "### Fixed\n\nSome text\n", /39.md:3: only/],
    ["39.md", "\n", /39.md: has no entries/],
  ])("rejects %s with %j", (name, text, message) => {
    expect(() => parseTicketFile(name, text)).toThrow(message);
  });
});

describe("check", () => {
  const issues = (ticket: number) =>
    ticket === 141 ? "pull request" : ticket === 999 ? "missing" : "issue";

  test("passes valid ticket files and skips changes/README.md", () => {
    writeChanges({ "39.md": "### Fixed\n\n- x\n" });
    expect(check(readTicketFiles(changes), header + previous, issues)).toEqual(
      [],
    );
  });

  test("reports every problem: format, a PR number, a missing issue, [Unreleased]", () => {
    writeChanges({
      "141.md": "### Fixed\n\n- x\n",
      "39.md": "### Bugs\n\n- x\n",
      "999.md": "### Fixed\n\n- x\n",
    });
    const problems = check(
      readTicketFiles(changes),
      `${header}## [Unreleased]\n\n${previous}`,
      issues,
    );
    expect(problems).toEqual([
      expect.stringMatching(/^CHANGELOG.md: has an \[Unreleased\] section/),
      expect.stringMatching(/^141.md: #141 is a pull request/),
      expect.stringMatching(/^39.md:1: headings are/),
      expect.stringMatching(/^999.md: #999 is not an issue/),
    ]);
  });
});

describe("release", () => {
  test("groups the entries by section, BREAKING first, then by ticket, and deletes the files", () => {
    writeChanges({
      "40.md": "### Fixed\n\n- Fix for 40\n",
      "12.md": `### Fixed

- Fix for 12
  - with a detail

### Changed

- Change for 12
`,
      "50.md": `### Changed

- **BREAKING: change for 50**. Migrate like this.

### Added

- Feature for 50
`,
    });

    release(changes, changelog, "3.0.0", "2026-12-02");

    expect(readFileSync(changelog, "utf8"))
      .toBe(`${header}## [3.0.0] - 2026-12-02

### Added

- Feature for 50

### Changed

- **BREAKING: change for 50**. Migrate like this.
- Change for 12

### Fixed

- Fix for 12
  - with a detail
- Fix for 40

${previous}`);
    expect(readdirSync(changes)).toEqual(["README.md"]);
  });

  test("adds the release at the end of a changelog with no versions yet", () => {
    writeFileSync(changelog, header);
    writeChanges({ "1.md": "### Added\n\n- First\n" });

    release(changes, changelog, "0.1.0", "2026-12-02");

    expect(readFileSync(changelog, "utf8")).toBe(
      `${header}## [0.1.0] - 2026-12-02\n\n### Added\n\n- First\n`,
    );
  });

  test("refuses when there are no ticket files, and changes nothing", () => {
    expect(() => release(changes, changelog, "3.0.0", "2026-12-02")).toThrow(
      /nothing to release/,
    );
    expect(readFileSync(changelog, "utf8")).toBe(header + previous);
  });

  test.each([
    [
      "an invalid file",
      { "40.md": "# Oops\n" },
      "3.0.0",
      "2026-12-02",
      /headings are/,
    ],
    ["a version already there", {}, "2.1.0", "2026-12-02", /already has 2.1.0/],
    ["a malformed version", {}, "v3", "2026-12-02", /isn't a version/],
    ["a malformed date", {}, "3.0.0", "2 Dec", /isn't a date/],
  ])("refuses %s, and changes nothing", (_, extra, version, date, message) => {
    writeChanges({ "39.md": "### Fixed\n\n- x\n", ...extra });

    expect(() => release(changes, changelog, version, date)).toThrow(message);
    expect(readFileSync(changelog, "utf8")).toBe(header + previous);
    expect(readdirSync(changes)).toContain("39.md");
  });
});
