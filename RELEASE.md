# Releasing

A release of this repository is cut by merging the release pull request that [release-please](https://github.com/googleapis/release-please) keeps open against `main`. The `Release` workflow in `.github/workflows/release.yml` runs on every push to `main`. It opens a pull request with a title like `chore: release 1.2.0`, holding the next version and its changelog entry, and updates that pull request as further changes merge.

## Cutting a release

1. Open the release pull request.
2. Check the version and the new `CHANGELOG.md` entry.
3. Check that the latest `Build` run on `main` passed. The `Release` workflow does not run the tests or the bundle check, and the release pull request does not trigger `Build`.
4. Merge the pull request.

The pull request can stay open until there is something worth releasing. A Dependabot update is a `build` commit, so it is enough on its own to open one.

## Release contents

Merging the pull request for version `1.2.0` starts a `Release` run that creates:

- the `v1.2.0` tag,
- the GitHub Release for that tag, and
- the floating tags `v1` and `v1.2`, which move to the released commit, or are created if they do not exist.

## Version numbers

The next version comes from the commits on `main` since the last release. The largest change among them decides it.

| Commit                                                           | Bump  | Next version after `1.2.3` |
| ---------------------------------------------------------------- | ----- | -------------------------- |
| Any type marked with `!` or carrying a `BREAKING CHANGE:` footer | Major | `2.0.0`                    |
| `feat`                                                           | Minor | `1.3.0`                    |
| `fix`, `perf`, `build`, or `revert`                              | Patch | `1.2.4`                    |

Other types, such as `chore`, `ci`, and `docs`, neither open a release pull request nor appear in the changelog unless they mark a breaking change.

To choose the version yourself, add a `Release-As` footer to the message of a commit merged to `main`:

```
chore: prepare the next major version

Release-As: 2.0.0
```

## Changelog entries

Do not edit the release pull request's branch, because the next update overwrites it. To fix an entry before the release, add an override block holding the corrected commit message to the body of the merged pull request that the entry came from:

```
BEGIN_COMMIT_OVERRIDE
fix: keep the report comment when a run finds no mutations
END_COMMIT_OVERRIDE
```

The next `Release` run picks it up.

The changelog has no section for deprecations, so name a deprecation in a commit subject.

## Release app

The `Release` workflow makes every write with the release app's token. The app must be on the bypass lists of the `main`, `release-branches`, and `release-tags` rulesets.

## Recovery

The `floating-tags` job runs after the release exists. If it fails, open the workflow run and choose "Re-run failed jobs". "Re-run all jobs" does not move the tags: the `release` job finds the release already made and reports that it created none, so `floating-tags` is skipped.
