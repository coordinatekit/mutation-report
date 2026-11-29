# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - {today}

### BREAKING CHANGES

- require Node 24 ([#18](https://github.com/coordinatekit/mutation-report/pull/18))
- rename the token input ([#17](https://github.com/coordinatekit/mutation-report/pull/17))
  The `token` input is now `github-token`.
  Rename it in every workflow that sets it.

### Deprecated

- add a reports input ([#19](https://github.com/coordinatekit/mutation-report/pull/19))
  The `path` input will be removed in 2.0.0.

### Features

- add a reports input ([#19](https://github.com/coordinatekit/mutation-report/pull/19))
- rename the token input ([#17](https://github.com/coordinatekit/mutation-report/pull/17))
- add a header input ([#12](https://github.com/coordinatekit/mutation-report/pull/12))

### Bug Fixes

- escape pipes in file names ([8d876c36e2a6267](https://github.com/coordinatekit/mutation-report/commit/8d876c36e2a626770356bd7da6a6300f0c980b6d))

### Performance

- read reports in parallel ([#13](https://github.com/coordinatekit/mutation-report/pull/13))

### Build

- bump esbuild from 0.28.1 to 0.28.2 ([#14](https://github.com/coordinatekit/mutation-report/pull/14))

### Reverts

- Revert "feat: add a report cache (#9)" ([a9ea5aaf9f85453](https://github.com/coordinatekit/mutation-report/commit/a9ea5aaf9f85453fee2487bf3bca5fa086309fbc))
- drop the report cache ([#15](https://github.com/coordinatekit/mutation-report/pull/15))

[1.1.0]: https://github.com/coordinatekit/mutation-report/releases/tag/v1.1.0

## [1.0.0] - 2026-01-06

### Features

- add the mutation report action ([#1](https://github.com/coordinatekit/mutation-report/pull/1))

[1.0.0]: https://github.com/coordinatekit/mutation-report/releases/tag/v1.0.0
