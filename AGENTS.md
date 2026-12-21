## Build and test

This repository is a GitHub Action written in TypeScript, on Node 24.

```bash
npm ci && npm test
npm run test:coverage           # writes coverage/lcov.info
npm run typecheck
npm run build                   # rewrites the committed dist/index.js
```

Run `pre-commit install` once per clone. The hooks format files with prettier, check them, and enforce Conventional Commits on the commit message. They also rebuild `dist/` when a commit changes the sources, `dist/`, or the package or TypeScript configuration. A rebuild that changes `dist/index.js` makes pre-commit abort the commit, so stage `dist/` and commit again.

## CI

On a pull request that changes the sources, tests, `action.yml`, npm or TypeScript configuration, `dist/`, or `.github/workflows/build.yml` or `smoke.yml`, the `Build` workflow typechecks, tests, and builds the head commit. It fails if the committed `dist/` does not match the fresh build. It runs the same typecheck, tests, and bundle check on each push to `main` that changes those paths, so a merge that leaves `dist/` out of date fails there. On same-repo pull requests, it posts a coverage comment and updates it on each push. After a successful build on a same-repo pull request, it calls `.github/workflows/smoke.yml`, which runs the head commit's bundle twice against the pull request, checks that there is one comment, and deletes it. Pull request titles are linted as Conventional Commits. Releases are cut by running `.github/workflows/release.yml` by hand, as described in `RELEASE.md`.
