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

| Input          | Default                                                      | Description                                                                                                                                      |
| -------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `reports`      | `**/{build/reports/pitest,target/pit-reports}/mutations.xml` | Glob for the reports, relative to the workspace.                                                                                                 |
| `header`       | `pitest`                                                     | Keys the comment, and shows in its heading unless it is `pitest`. Two uses on one pull request need different headers to keep separate comments. |
| `github-token` | `${{ github.token }}`                                        | Token that posts the comment. It needs `pull-requests: write`.                                                                                   |

The default `reports` finds Gradle's and Maven's report locations at any depth, so it covers a single-module project, a nested module such as `libs/core`, and a report aggregated at the root. Maven's `timestampedReports` option puts each report in a dated folder, so a project that enables it has to set `reports`. Every file the glob matches has to be a PITest report. The step fails, naming the file, if one has malformed XML, does not have `<mutations>` as its only top-level element, or has a mutant with a missing or empty `mutatedClass`, `sourceFile`, `status`, or `detected`.

The action finds each source file among the files git tracks in the checkout, and assumes the workspace is the repository's root. A mutant's package and source file name give a path such as `org/example/Banner.java`, and a tracked file matches when its path ends with those whole segments, so `app/src/main/java/org/example/Banner.java` matches and `app/src/main/java/xorg/example/Banner.java` does not. The search starts at the report's folder and moves up one parent at a time, stopping at the first folder that holds a match anywhere below it. For `app/build/reports/pitest/mutations.xml`, the module's own `app/src/main/java/org/example/Banner.java` wins over a copy in a sibling module. When that folder holds several matches, the one with the fewest folders is linked, and if two or more tie for fewest, the file is not linked. A report outside the workspace searches the whole repository.

A file the search does not find shows its package path, such as `org/example/Banner.java`, without a link. That includes generated sources and files whose folders do not mirror their package, which Kotlin allows. Links need a git checkout. Without one, the action logs a warning and links no file.

## The comment

| Reports hold mutants | Comment exists | Result                                                          |
| -------------------- | -------------- | --------------------------------------------------------------- |
| Yes                  | No             | Creates the comment with the tables.                            |
| Yes                  | Yes            | Updates the comment with the tables.                            |
| No                   | Yes            | Updates the comment to "Nothing to report for the latest push." |
| No                   | No             | Does nothing.                                                   |

The action finds its comment by a hidden `<!-- mutation-report {header} -->` marker, among the comments its token's own account wrote. It passes over a minimized comment and creates a new one.

The comment's heading is "Mutation Testing" when `header` is `pitest`. Any other value follows in parentheses, so `nightly` gives "Mutation Testing (nightly)".

The comment has an overall table and a table with one row per source file. A collapsed legend below the tables explains the two ratio columns and the 🍏 or 🍎 mark. A row links the file's name to the file at the pull request's head commit when the file was found. Files with the highest test strength come first, and files with the same strength sort by name, then by package path. Files whose strength is `n/a` come last. Nested classes count toward their outer class's file.

GitHub limits a comment to 65,536 characters. When the comment would be longer, the file table leaves out as few rows as it can from the top, so files with the highest test strength go first and files whose strength is `n/a` go last. A line above the file table says how many files are missing. The file table is left out if no row fits. The overall table still counts every file, and the legend is always kept.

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

On a pull request, and on each push to `main`, the `Build` workflow rebuilds `dist/` and fails if the committed bundle differs. To keep the bundle current locally, run `pre-commit install` once per clone. A hook then rebuilds `dist/` on each commit that changes the sources, `dist/`, or the package or TypeScript configuration. The hook cannot add the rebuilt bundle to the commit. When it changes `dist/index.js`, pre-commit aborts the commit, so stage the bundle with `git add dist/` and commit again.
