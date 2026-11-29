/*
 * Copyright 2025-present Andy Marek
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *    http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// A git hook sets GIT_DIR and others, which would point the fixture's commands at this repository.
const ENV: NodeJS.ProcessEnv = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  ),
  // Keeps settings such as commit signing or a global hooks path out of the fixture.
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.com",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.com",
};

type Commit = { date: string; message: string[] };

const FIRST_RELEASE: Commit[] = [
  {
    date: "2026-01-06",
    message: ["feat: add the mutation report action (#1)"],
  },
];

const SECOND_RELEASE: Commit[] = [
  { date: "2026-02-01", message: ["feat: add a header input (#12)"] },
  { date: "2026-02-02", message: ["fix(comment): escape pipes in file names"] },
  { date: "2026-02-03", message: ["perf: read reports in parallel (#13)"] },
  {
    date: "2026-02-04",
    message: ["build: bump esbuild from 0.28.1 to 0.28.2 (#14)"],
  },
  { date: "2026-02-05", message: ["revert: drop the report cache (#15)"] },
  { date: "2026-02-06", message: ['Revert "feat: add a report cache (#9)"'] },
  { date: "2026-02-07", message: ["chore: release v1.0.0"] },
  { date: "2026-02-08", message: ["docs: describe the header input (#16)"] },
  {
    date: "2026-02-09",
    message: [
      "feat!: rename the token input (#17)",
      "BREAKING CHANGE: The `token` input is now `github-token`.\nRename it in every workflow that sets it.",
    ],
  },
  { date: "2026-02-10", message: ["chore!: require Node 24 (#18)"] },
  {
    date: "2026-02-11",
    message: [
      "feat: add a reports input (#19)",
      "Takes a glob, where `path` took one file (#4).",
      "DEPRECATED: The `path` input will be removed in 2.0.0.",
    ],
  },
];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

describe("cliff.toml", () => {
  let repository: string;

  beforeEach(async () => {
    repository = await mkdtemp(join(tmpdir(), "mutation-report-"));
  });

  afterEach(async () => {
    await rm(repository, { recursive: true });
  });

  async function git(args: string[], date?: string): Promise<void> {
    const timestamp = date && `${date}T12:00:00Z`;
    await run("git", args, {
      cwd: repository,
      env: {
        ...ENV,
        GIT_AUTHOR_DATE: timestamp,
        GIT_COMMITTER_DATE: timestamp,
      },
    });
  }

  async function commit({ date, message }: Commit): Promise<void> {
    const paragraphs = message.flatMap((paragraph) => ["-m", paragraph]);
    await git(["commit", "--quiet", "--allow-empty", ...paragraphs], date);
  }

  it("renders a changelog in foundation's format", async () => {
    await git(["init", "--quiet", "--initial-branch=main"]);
    for (const each of FIRST_RELEASE) {
      await commit(each);
    }
    await git(["tag", "-a", "v1.0.0", "-m", "v1.0.0"], "2026-01-06");
    await git(["tag", "v1"]);
    for (const each of SECOND_RELEASE) {
      await commit(each);
    }
    const expected = await readFile(
      join(ROOT, "test/fixtures/changelog.md"),
      "utf8",
    );

    // git-cliff dates the --tag release from the clock, so the run can straddle midnight UTC.
    const before = today();
    const { stdout } = await run(
      join(ROOT, "node_modules/.bin/git-cliff"),
      [
        "--config",
        join(ROOT, "cliff.toml"),
        "--repository",
        repository,
        "--tag",
        "v1.1.0",
      ],
      { cwd: repository, env: ENV },
    );
    const after = today();

    const date = stdout.includes(`## [1.1.0] - ${after}`) ? after : before;
    assert.equal(stdout, expected.replace("{today}", date));
  });
});
