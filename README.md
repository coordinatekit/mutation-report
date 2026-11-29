# Mutation Testing Report

A GitHub Action that turns [PITest](https://pitest.org) `mutations.xml` reports into a job summary and, on a pull request, a comment. It only reports. The calling workflow chooses the classes to mutate and runs PITest, with `XML` among its `outputFormats`.

Every run writes its results to the job summary, including push, scheduled, and manually dispatched runs. A `pull_request` run then also creates or updates a comment on the pull request. If the summary cannot be written, the action logs a notice, and that failure does not fail the step. A pull request from a fork gets a read-only token, so the action cannot comment on one, and the step fails if it has anything to post. The summary is written first, so the run page still shows the results.

## Usage

```yaml
permissions:
  contents: read
  pull-requests: write # Needed only to comment on a pull request.

# After checkout and the PITest step:
- name: Report mutation results
  uses: coordinatekit/mutation-report@v1
```

Run the step only after PITest succeeds. Do not add `if: always()`. A failed PITest run can leave no reports, and the comment and summary would then say there is nothing to report.

## Inputs

| Input                         | Default                                                      | Description                                                                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `reports`                     | `**/{build/reports/pitest,target/pit-reports}/mutations.xml` | Glob for the reports, relative to the workspace.                                                                                                                                                                                     |
| `reference-reports`           | none                                                         | Glob for reports to compare against, such as the base branch's, relative to the workspace or absolute. See [Comparing with reference reports](#comparing-with-reference-reports).                                                    |
| `mutation-coverage-threshold` | `80`                                                         | The lowest mutation coverage, as a percentage from 0 to 100, that gets 🟢 instead of 🔴. It is on the same scale as PITest's `mutationThreshold`. The step fails if the value is not a number from 0 to 100, such as `80` or `72.5`. |
| `header`                      | `pitest`                                                     | Keys the comment and titles the job summary. Both headings show it unless it is `pitest`. Two uses on one pull request need different headers to keep separate comments.                                                             |
| `github-token`                | `${{ github.token }}`                                        | Token that posts the comment. It needs `pull-requests: write` only to comment on a pull request.                                                                                                                                     |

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

The job summary is written in every case.

The action finds its comment by a hidden `<!-- mutation-report {header} -->` marker, among the comments its token's own account wrote. It passes over a minimized comment and creates a new one.

The comment's heading is "Mutation Testing" when `header` is `pitest`. Any other value follows in parentheses, so `nightly` gives "Mutation Testing (nightly)".

The comment has an overall table and a table with one row per source file. A collapsed legend below the tables explains the two ratio columns and the 🟢 or 🔴 circle. In a [comparison](#comparing-with-reference-reports), the legend also explains the arrows and the Change columns. A row links the file's name to the file at the commit under test when the file was found. That is the pull request's head commit when the event has a pull request, and the event's own commit otherwise. Files with the highest test strength come first, and files with the same strength sort by name, then by package path. Files whose strength is `n/a` come last. Nested classes count toward their outer class's file.

GitHub limits a comment to 65,536 characters. When the comment would be longer, the file table leaves out as few rows as it can from the top, so files with the highest test strength go first and files whose strength is `n/a` go last. A line above the file table says how many files are missing. The file table is left out if no row fits. The overall table still counts every file, and the legend is always kept.

Each mutant is killed, survived, or without coverage. A killed mutant is one PITest marks as detected, which includes timeouts, memory errors, run errors, and non-viable mutants. A mutant without coverage has status `NO_COVERAGE`, meaning no test ran its line. Every other undetected mutant survived. Both ratio columns show a percentage and the counts behind it, as in `83.3% (5/6)`.

| Column            | Meaning                                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mutation coverage | Killed mutants out of all mutants. The cell starts with 🟢 when the coverage is at or above `mutation-coverage-threshold`, 80% by default, and with 🔴 below it. |
| Test strength     | Killed mutants out of killed and survived, so mutants without coverage do not count. It shows `n/a (0/0)` when both are zero.                                    |

## Comparing with reference reports

With `reference-reports` set, both tables show how the numbers differ from a second set of PITest reports, the reference, which usually comes from the base branch. The action does not produce or download these reports. The calling workflow puts them on the runner, for example from an artifact or a cache. Reference reports must not match `reports`. If any file matches both, the step fails.

In this example, one workflow runs on pull requests and on pushes to the base branch. A push uploads its reports as an artifact, and a pull request downloads the artifact from the latest successful push run on its base branch. A push reports its own results without a comparison, because `reference-reports` is empty there. The workflow file is `build.yml`, so change that name to match yours. The upload path is for Gradle, and Maven's is `**/target/pit-reports/mutations.xml`.

```yaml
permissions:
  contents: read
  pull-requests: write
  actions: read # To download an artifact from another run.

# After checkout and the PITest step:
- name: Upload the reference reports
  if: github.event_name == 'push'
  uses: actions/upload-artifact@v7
  with:
    name: pitest-reports
    path: "**/build/reports/pitest/mutations.xml"

- name: Find the base branch's run
  if: github.event_name == 'pull_request'
  id: base
  env:
    GH_TOKEN: ${{ github.token }}
    BASE_REF: ${{ github.base_ref }}
  run: |
    id=$(gh run list --workflow build.yml --branch "$BASE_REF" --event push \
      --status success --limit 1 --json databaseId --jq '.[0].databaseId')
    echo "run-id=$id" >> "$GITHUB_OUTPUT"

- name: Download the reference reports
  if: steps.base.outputs.run-id != ''
  continue-on-error: true
  uses: actions/download-artifact@v8
  with:
    name: pitest-reports
    path: ${{ runner.temp }}/reference
    run-id: ${{ steps.base.outputs.run-id }}
    github-token: ${{ github.token }}

- name: Report mutation results
  uses: coordinatekit/mutation-report@v1
  with:
    reference-reports: ${{ github.event_name == 'pull_request' && format('{0}/reference/**/mutations.xml', runner.temp) || '' }}
```

The download goes to the runner's temporary folder, outside the workspace, so the default `reports` glob cannot match the reference reports. The base branch's run has to mutate the classes that the pull request's run mutates, because a file missing from the reference shows as `new`.

The latest successful run may not match the base code that the pull request is tested with. It is older while a newer run is in progress or after one fails, and the other changes in between then show as the pull request's own. With no successful run, the download is skipped. With `continue-on-error`, a failed download, such as of an expired artifact, does not fail the job. In both cases the report has no comparison, as described at the end of this section. `continue-on-error` hides every cause of a failed download, so check that step's log when a comparison is unexpectedly missing.

The columns are `Mutation coverage`, `Change`, `Test strength`, and `Change`. A ratio cell such as `80.0% → 90.0% (9/10)` gives the reference's percentage, then this pull request's percentage and counts. The Mutation coverage cell puts the circle before this pull request's value, as in `80.0% → 🟢 90.0% (9/10)`, and judges only that value. Rows keep the usual order, which goes by this pull request's test strength.

Files pair by package path and name, such as `org/example/Banner.java`, and the action compares each file's counts without matching individual mutants. Every file in `reports` has a row, and a file found only in the reference is left out. The overall row compares every file in `reports` with the reference counts for those same files, counting each package path once. A new file therefore adds to this pull request's side only, and a file found only in the reference adds to neither side. When no file is in the reference, the overall row's ratio cells start with `n/a →` and its Change cells show `n/a`.

A change is the difference in percentage points, computed from the exact ratios and rounded to one decimal place. The percentages beside it are rounded down, so subtracting them can give a slightly different number: `0.0% → 66.6% (2/3)` has a change of `+66.7`.

| Change cell | Meaning                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------- |
| `⬆️ +10.0`  | The ratio improved.                                                                         |
| `⬇️ -3.2`   | The ratio declined.                                                                         |
| `➖ 0.0`    | The change rounds to 0.0.                                                                   |
| `new`       | The file is not in the reference, and its ratio cells show only this pull request's values. |
| `n/a`       | The ratio is `n/a` on at least one side.                                                    |

Two modules' reports can hold the same package path. A comparison merges those rows and adds up their counts. The merged row links to the file only if the search found the same file for each of them, and otherwise shows the package path without a link. Without `reference-reports`, each report keeps its own rows.

If the `reference-reports` glob matches no report, or the matched reports hold no mutants, the action logs a warning. The report then has no comparison, and a line under the overall table says why. That line counts toward the report's size limit and is always kept. A reference report that the action cannot read as a PITest report fails the step, naming the file, as one in `reports` does.

## Development

The sources are TypeScript. Node 24 runs the tests directly by stripping the types, and `tsc` only checks them. GitHub runs the committed `dist/index.js`, which esbuild bundles from `src/`.

```bash
npm ci
npm run typecheck
npm test
npm run build
```

On a pull request, and on each push to `main`, the `Build` workflow rebuilds `dist/` and fails if the committed bundle differs. To keep the bundle current locally, run `pre-commit install` once per clone. A hook then rebuilds `dist/` on each commit that changes the sources, `dist/`, or the package or TypeScript configuration. The hook cannot add the rebuilt bundle to the commit. When it changes `dist/index.js`, pre-commit aborts the commit, so stage the bundle with `git add dist/` and commit again.
