# Mutation Testing Report

A GitHub Action that turns [PITest](https://pitest.org) `mutations.xml` reports into a pull request comment. It only reports. The calling workflow chooses the classes to mutate and runs PITest, with `XML` among its `outputFormats`.

It runs only on `pull_request` events and fails on any other. A pull request from a fork gets a read-only token, so the action cannot comment on one, and the step fails if it has anything to post.

## Usage

```yaml
permissions:
  contents: read
  pull-requests: write

# After checkout and the PITest step:
- name: Add mutation results to PR
  uses: coordinatekit/mutation-report@v1
```

Run the step only after PITest succeeds. Do not add `if: always()`. A failed PITest run can leave no reports, and the comment would then say there is nothing to report.

## Inputs

| Input          | Default                                | Description                                                                                                                                      |
| -------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `reports`      | `*/build/reports/pitest/mutations.xml` | Glob for the reports, relative to the workspace. Each match starts with its module's directory.                                                  |
| `header`       | `pitest`                               | Keys the comment, and shows in its heading unless it is `pitest`. Two uses on one pull request need different headers to keep separate comments. |
| `github-token` | `${{ github.token }}`                  | Token that posts the comment. It needs `pull-requests: write`.                                                                                   |

A report's module is the first segment of its path, so modules have to sit directly under the workspace. Source files are linked under `<module>/src/main/java`. Every file the glob matches has to be a PITest report. The step fails, naming the file, if one has malformed XML, does not have `<mutations>` as its only top-level element, or has a mutant with a missing or empty `mutatedClass`, `sourceFile`, `status`, or `detected`.

## The comment

| Reports hold mutants | Comment exists | Result                                                          |
| -------------------- | -------------- | --------------------------------------------------------------- |
| Yes                  | No             | Creates the comment with the tables.                            |
| Yes                  | Yes            | Updates the comment with the tables.                            |
| No                   | Yes            | Updates the comment to "Nothing to report for the latest push." |
| No                   | No             | Does nothing.                                                   |

The action finds its comment by a hidden `<!-- mutation-report {header} -->` marker, among the comments its token's own account wrote. It passes over a minimized comment and creates a new one.

The comment's heading is "Mutation Testing" when `header` is `pitest`. Any other value follows in parentheses, so `nightly` gives "Mutation Testing (nightly)".

The comment has an overall table and a table with one row per source file, which links to the file at the pull request's head commit. Files with the highest test strength come first, and files with the same strength sort by name. Files whose strength is `n/a` come last. Nested classes count toward their outer class's file.

GitHub limits a comment to 65,536 characters. When the comment would be longer, the file table leaves out as few rows as it can from the top, so files with the highest test strength go first and files whose strength is `n/a` go last. A line above the file table says how many files are missing. The file table is left out if no row fits. The overall table still counts every file.

Each mutant is killed, survived, or without coverage. A killed mutant is one PITest marks as detected, which includes timeouts, memory errors, run errors, and non-viable mutants. A mutant without coverage has status `NO_COVERAGE`, meaning no test ran its line. Every other undetected mutant survived. Both ratio columns show a percentage and the counts behind it, as in `83.3% (5/6)`.

| Column            | Meaning                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Mutation coverage | Killed mutants out of all mutants.                                                                                            |
| Test strength     | Killed mutants out of killed and survived, so mutants without coverage do not count. It shows `n/a (0/0)` when both are zero. |
| (unnamed)         | 🍏 for a test strength of 80% or more, and 🍎 below that or for `n/a`.                                                        |

## Development

The sources are TypeScript. Node 24 runs the tests directly by stripping the types, and `tsc` only checks them. GitHub runs the committed `dist/index.js`, which esbuild bundles from `src/`.

```bash
npm ci
npm run typecheck
npm test
npm run build
```

On a pull request, the `Build` workflow rebuilds `dist/` and commits any change to a branch in this repository. On a pull request from a fork, it fails if the committed bundle is out of date.
