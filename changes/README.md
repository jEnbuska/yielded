# Changelog entries, one file per ticket

A ticket whose change users can notice (a fix, a new feature, a changed behaviour or type) writes its changelog entries here, in `changes/<ticket>.md`, instead of in [`CHANGELOG.md`](../CHANGELOG.md). Every PR writes a file of its own, so two PRs never conflict on the changelog.

- The file is named after the **ticket**, not the PR: the fix for issue #39, made in PR #141, goes in `changes/39.md`.
- A ticket split over several PRs keeps one file, which each PR updates.
- When releasing to `main`, `pnpm changelog release <version>` adds every file's entries to `CHANGELOG.md` under the new version and deletes the files (CONTRIBUTING.md's "Releases").

## Format

Plain Markdown: a `### ` heading for each section, with one list item per entry under it, as in `CHANGELOG.md`. The sections are Keep a Changelog's: `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed` and `Security`. A file may use several sections.

```markdown
### Changed

- **BREAKING: `flatMap` works like the native `Iterator.prototype.flatMap`**: the mapper must return an iterable or an iterator. Use `map` for a plain value, or return the value in an array.

### Fixed

- `Yielded.reduce` (the sync flow) returns the reduced value, as its type says, instead of a Promise of it
```

- An entry is a `- ` list item. Lines indented under it, such as a nested list, belong to it. Nothing else is allowed: no other headings, and no text outside a list item.
- A breaking change starts with `**BREAKING: ` and says how to migrate. The release lists BREAKING entries first in their section.
- Write for the library's users: what changed for them, not how the code changed.

`pnpm changelog check`, run by CI, fails if a file isn't named after an existing issue or has anything but these sections and list items.
