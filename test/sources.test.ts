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
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { promisify } from "node:util";

import { listTrackedFiles, sourceLocator } from "../src/sources.ts";

const run = promisify(execFile);

describe("listTrackedFiles", () => {
  let saved: NodeJS.ProcessEnv;
  let root: string;

  // A pre-commit hook or CI can set variables such as GIT_DIR that point git at another repository, so the tests clear
  // them, ignore the user's configuration, and keep git from finding a repository above the temporary directory.
  before(async () => {
    saved = { ...process.env };
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("GIT_")) {
        delete process.env[name];
      }
    }
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    process.env.GIT_CONFIG_GLOBAL = devNull;
    process.env.GIT_CEILING_DIRECTORIES = await realpath(tmpdir());
  });

  after(() => {
    process.env = saved;
  });

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mutation-report-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true });
  });

  async function write(path: string): Promise<void> {
    await mkdir(resolve(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), "");
  }

  it("lists only the tracked files", async () => {
    await run("git", ["init", "-q"], { cwd: root });
    for (const path of ["a.txt", "nested/dir/b.txt", "with space.txt"]) {
      await write(path);
      await run("git", ["add", path], { cwd: root });
    }
    await write("untracked.txt");

    assert.deepEqual(await listTrackedFiles(root), [
      "a.txt",
      "nested/dir/b.txt",
      "with space.txt",
    ]);
  });

  it("rejects outside a git repository", async () => {
    await write("a.txt");

    await assert.rejects(listTrackedFiles(root));
  });
});

describe("sourceLocator", () => {
  const ROOT = resolve(tmpdir(), "repository");
  const GRADLE = "build/reports/pitest/mutations.xml";
  const BANNER = "org/example/Banner.java";

  function find(
    files: string[],
    reportPath: string,
    source = BANNER,
  ): string | null {
    return sourceLocator(ROOT, files)(reportPath)(source);
  }

  it("prefers the report's own module over a sibling's copy", () => {
    const files = [
      "app/src/main/java/org/example/Banner.java",
      "lib/src/main/java/org/example/Banner.java",
    ];

    assert.equal(
      find(files, join("app", GRADLE)),
      "app/src/main/java/org/example/Banner.java",
    );
    assert.equal(
      find(files, join("lib", GRADLE)),
      "lib/src/main/java/org/example/Banner.java",
    );
  });

  it("finds a file in a single-module Gradle project", () => {
    const files = ["README.md", "src/main/java/org/example/Banner.java"];

    assert.equal(find(files, GRADLE), "src/main/java/org/example/Banner.java");
  });

  it("finds a file in a Maven project", () => {
    const files = ["pom.xml", "src/main/java/org/example/Banner.java"];

    assert.equal(
      find(files, join("target", "pit-reports", "mutations.xml")),
      "src/main/java/org/example/Banner.java",
    );
  });

  it("finds a file under a nested module's Kotlin source root", () => {
    const files = ["libs/core/src/main/kotlin/org/example/Banner.kt"];

    assert.equal(
      find(files, join("libs", "core", GRADLE), "org/example/Banner.kt"),
      "libs/core/src/main/kotlin/org/example/Banner.kt",
    );
  });

  it("finds files in every module for a report at the root", () => {
    const locate = sourceLocator(ROOT, [
      "app/src/main/java/org/example/Banner.java",
      "lib/src/main/java/org/example/Plugin.java",
    ])(GRADLE);

    assert.equal(locate(BANNER), "app/src/main/java/org/example/Banner.java");
    assert.equal(
      locate("org/example/Plugin.java"),
      "lib/src/main/java/org/example/Plugin.java",
    );
  });

  it("matches whole path segments only", () => {
    const files = [
      "app/src/main/java/xorg/example/Banner.java",
      "app/src/main/java/org/example/MyBanner.java",
    ];

    assert.equal(find(files, join("app", GRADLE)), null);
  });

  it("matches case-sensitively", () => {
    const files = ["app/src/main/java/org/Example/Banner.java"];

    assert.equal(find(files, join("app", GRADLE)), null);
  });

  it("finds a default package class's file", () => {
    const files = [
      "app/src/main/java/Foo.java",
      "app/src/main/java/org/example/Foo.java",
    ];

    assert.equal(
      find(files, join("app", GRADLE), "Foo.java"),
      "app/src/main/java/Foo.java",
    );
  });

  it("finds nothing when no file matches", () => {
    const files = ["app/src/main/java/org/example/Other.java"];

    assert.equal(find(files, join("app", GRADLE)), null);
  });

  it("walks up from an absolute report path inside the root", () => {
    const files = [
      "app/src/main/java/org/example/Banner.java",
      "lib/src/main/java/org/example/Banner.java",
    ];

    assert.equal(
      find(files, join(ROOT, "app", GRADLE)),
      "app/src/main/java/org/example/Banner.java",
    );
  });

  it("searches the whole repository for a report outside the root", () => {
    const files = [
      "lib/src/main/java/org/example/Banner.java",
      "app/src/main/java/org/other/Banner.java",
    ];

    assert.equal(
      find(files, join("..", "elsewhere", GRADLE)),
      "lib/src/main/java/org/example/Banner.java",
    );
    assert.equal(
      find(files, resolve(ROOT, "..", "elsewhere", GRADLE)),
      "lib/src/main/java/org/example/Banner.java",
    );
  });

  it("treats a folder whose name starts with two dots as inside the root", () => {
    const files = [
      "..cache/src/main/java/org/example/Banner.java",
      "app/src/main/java/org/example/Banner.java",
    ];

    assert.equal(
      find(files, join("..cache", GRADLE)),
      "..cache/src/main/java/org/example/Banner.java",
    );
  });

  it("picks the match with the fewest folders", () => {
    const files = [
      "app/src/test/resources/project/src/main/java/org/example/Banner.java",
      "app/src/main/java/org/example/Banner.java",
    ];

    assert.equal(
      find(files, join("app", GRADLE)),
      "app/src/main/java/org/example/Banner.java",
    );
  });

  it("finds nothing on a tie for fewest folders, without moving up", () => {
    const files = [
      "app/src/main/java/org/example/Banner.java",
      "app/src/other/java/org/example/Banner.java",
      "src/org/example/Banner.java",
    ];

    assert.equal(find(files, join("app", GRADLE)), null);
  });
});
