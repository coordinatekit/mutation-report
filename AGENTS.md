## Build and test

This repository is a GitHub Action written in TypeScript, on Node 24.

```bash
npm ci && npm test
npm run test:coverage           # writes coverage/lcov.info
npm run typecheck
npm run build                   # rewrites the committed dist/index.js
```

Run `pre-commit install` once per clone. The hooks format files with prettier, check them, and enforce Conventional Commits on the commit message.

## CI

On a pull request that changes the sources, tests, `action.yml`, npm or TypeScript configuration, or `.github/workflows/build.yml` or `smoke.yml`, the `Build` workflow typechecks, tests, and builds. On same-repo pull requests, it posts a coverage comment and updates it on each push. It pushes a `build:` commit with the rebuilt `dist/` on same-repo pull requests, and on forks fails if `dist/` is out of date. After a successful build on a same-repo pull request, it calls `.github/workflows/smoke.yml`, which runs the built action twice against the pull request, checks that there is one comment, and deletes it. Pull request titles are linted as Conventional Commits.
