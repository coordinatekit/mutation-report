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
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  overlapMessage,
  overlappingReports,
  readReports,
} from "../src/gather.ts";

const PATTERN = "*/build/reports/pitest/mutations.xml";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mutation-report-"));
});

afterEach(async () => {
  await rm(root, { recursive: true });
});

async function writeReport(module: string, xml: string): Promise<void> {
  const directory = join(root, module, "build/reports/pitest");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "mutations.xml"), xml);
}

describe("readReports", () => {
  it("reads each report with its path, in path order", async () => {
    await writeReport("cli-brand", "<second/>");
    await writeReport("architecture", "<first/>");

    const reports = await readReports(PATTERN, root);

    assert.deepEqual(reports, [
      {
        path: join("architecture", "build/reports/pitest/mutations.xml"),
        xml: "<first/>",
      },
      {
        path: join("cli-brand", "build/reports/pitest/mutations.xml"),
        xml: "<second/>",
      },
    ]);
  });

  it("skips a module whose report is missing", async () => {
    await writeReport("cli-brand", "<mutations/>");
    await mkdir(join(root, "concordance/build/reports/pitest"), {
      recursive: true,
    });

    const reports = await readReports(PATTERN, root);

    assert.deepEqual(
      reports.map((report) => report.path),
      [join("cli-brand", "build/reports/pitest/mutations.xml")],
    );
  });

  it("reads nothing when no module wrote a report", async () => {
    assert.deepEqual(await readReports(PATTERN, root), []);
  });

  it("reads a report through an absolute pattern", async () => {
    await writeReport("app", "<mutations/>");
    const path = join(root, "app/build/reports/pitest/mutations.xml");

    const reports = await readReports(path, root);

    assert.deepEqual(reports, [{ path, xml: "<mutations/>" }]);
  });

  it("finds root, nested Gradle, and Maven reports with the default pattern", async () => {
    const action = await readFile(
      new URL("../action.yml", import.meta.url),
      "utf8",
    );
    const pattern = action.match(/^ {4}default: "(.+mutations\.xml)"$/m)?.[1];
    assert.ok(pattern !== undefined, "no reports default in action.yml");
    await writeReport("", "<root/>");
    await writeReport("libs/core", "<nested/>");
    const maven = join(root, "service/target/pit-reports");
    await mkdir(maven, { recursive: true });
    await writeFile(join(maven, "mutations.xml"), "<maven/>");

    const reports = await readReports(pattern, root);

    assert.deepEqual(
      reports.map((report) => report.path),
      [
        join("build/reports/pitest/mutations.xml"),
        join("libs/core/build/reports/pitest/mutations.xml"),
        join("service/target/pit-reports/mutations.xml"),
      ],
    );
  });
});

describe("overlappingReports", () => {
  it("finds a report that both patterns match", async () => {
    await writeReport("app", "<mutations/>");
    const reports = await readReports(PATTERN, root);
    const references = await readReports(PATTERN, root);

    const overlap = overlappingReports(reports, references, root);

    assert.deepEqual(overlap, [
      join("app", "build/reports/pitest/mutations.xml"),
    ]);
  });

  it("finds a report matched by a relative and an absolute pattern", async () => {
    await writeReport("app", "<mutations/>");
    const path = join(root, "app/build/reports/pitest/mutations.xml");
    const reports = await readReports(PATTERN, root);
    const references = await readReports(path, root);

    const overlap = overlappingReports(reports, references, root);

    assert.deepEqual(overlap, [path]);
  });

  it("finds nothing when the patterns match different files", async () => {
    await writeReport("app", "<mutations/>");
    await writeReport("base", "<mutations/>");
    const reports = await readReports(
      "app/build/reports/pitest/mutations.xml",
      root,
    );
    const references = await readReports(
      "base/build/reports/pitest/mutations.xml",
      root,
    );

    const overlap = overlappingReports(reports, references, root);

    assert.deepEqual(overlap, []);
  });

  it("lists only the overlapping reference reports, in path order", async () => {
    await writeReport("cli-brand", "<mutations/>");
    await writeReport("base", "<mutations/>");
    await writeReport("architecture", "<mutations/>");
    const reports = await readReports(
      "{architecture,cli-brand}/build/reports/pitest/mutations.xml",
      root,
    );
    const references = await readReports(PATTERN, root);

    const overlap = overlappingReports(reports, references, root);

    assert.deepEqual(overlap, [
      join("architecture", "build/reports/pitest/mutations.xml"),
      join("cli-brand", "build/reports/pitest/mutations.xml"),
    ]);
  });

  it("finds a report that a pattern reaches through the root's parent", async () => {
    await writeReport("app", "<mutations/>");
    const reports = await readReports(PATTERN, root);
    const references = await readReports(
      `../${basename(root)}/app/build/reports/pitest/mutations.xml`,
      root,
    );

    const overlap = overlappingReports(reports, references, root);

    assert.deepEqual(overlap, [
      join("..", basename(root), "app/build/reports/pitest/mutations.xml"),
    ]);
  });
});

describe("overlapMessage", () => {
  it("words the failure for one report", () => {
    assert.equal(
      overlapMessage(["base/mutations.xml"]),
      "Reference reports must not match `reports`, but 1 does: base/mutations.xml.",
    );
  });

  it("words the failure for several reports", () => {
    assert.equal(
      overlapMessage(["a/mutations.xml", "b/mutations.xml", "c/mutations.xml"]),
      "Reference reports must not match `reports`, but 3 do, including a/mutations.xml.",
    );
  });
});
