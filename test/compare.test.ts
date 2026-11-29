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
import { describe, it } from "node:test";

import {
  change,
  compareTo,
  coverage,
  overall,
  strength,
  type Row,
} from "../src/compare.ts";
import type { Counts, FileCounts } from "../src/report.ts";

function counts(killed: number, survived: number, noCoverage = 0): Counts {
  return { killed, survived, noCoverage };
}

function file(
  source: string,
  killed: number,
  survived: number,
  noCoverage = 0,
  path: string | null = `src/${source}`,
): FileCounts {
  return { source, path, ...counts(killed, survived, noCoverage) };
}

function row(current: Counts, reference: Counts | null): Row {
  return { label: { kind: "overall" }, current, reference };
}

describe("compareTo", () => {
  it("pairs a file with the reference counts for its source", () => {
    const rows = compareTo(
      [file("A.java", 3, 1, 2)],
      [file("A.java", 1, 2, 3, null)],
    );

    assert.deepEqual(rows, [
      {
        label: { kind: "file", source: "A.java", path: "src/A.java" },
        current: counts(3, 1, 2),
        reference: counts(1, 2, 3),
      },
    ]);
  });

  it("gives a file that is not in the reference a null reference", () => {
    const [only] = compareTo([file("A.java", 1, 0)], [file("B.java", 1, 0)]);

    assert.equal(only.reference, null);
  });

  it("drops a file that is only in the reference", () => {
    const rows = compareTo(
      [file("A.java", 1, 0)],
      [file("A.java", 1, 0), file("Gone.java", 5, 0)],
    );

    assert.deepEqual(
      rows.map((each) => each.label.source),
      ["A.java"],
    );
  });

  it("adds up reference files that share a source", () => {
    const [only] = compareTo(
      [file("A.java", 1, 0)],
      [file("A.java", 1, 2, 3), file("A.java", 10, 20, 30)],
    );

    assert.deepEqual(only.reference, counts(11, 22, 33));
  });

  it("merges current files that share a source, keeping a shared path", () => {
    const rows = compareTo(
      [file("A.java", 1, 2, 3), file("A.java", 10, 20, 30)],
      [file("A.java", 5, 0)],
    );

    assert.deepEqual(rows, [
      {
        label: { kind: "file", source: "A.java", path: "src/A.java" },
        current: counts(11, 22, 33),
        reference: counts(5, 0),
      },
    ]);
  });

  for (const [description, paths] of [
    ["differ", ["app/A.java", "lib/A.java"]],
    ["are partly unknown", ["app/A.java", null]],
    ["start unknown", [null, "app/A.java"]],
    ["differ before one repeats", ["app/A.java", "lib/A.java", "lib/A.java"]],
  ] as const) {
    it(`gives a merged row no path when the paths ${description}`, () => {
      const rows = compareTo(
        paths.map((path) => file("A.java", 1, 0, 0, path)),
        [],
      );

      assert.deepEqual(
        rows.map((each) => each.label),
        [{ kind: "file", source: "A.java", path: null }],
      );
    });
  }

  it("leaves its arguments unchanged", () => {
    const current = [file("A.java", 1, 0), file("A.java", 2, 0)];
    const reference = [file("A.java", 3, 0), file("A.java", 4, 0)];
    const before = structuredClone({ current, reference });

    compareTo(current, reference);

    assert.deepEqual({ current, reference }, before);
  });
});

describe("overall", () => {
  const CURRENT = [file("A.java", 1, 2, 3), file("New.java", 10, 20, 30)];

  it("adds up the current counts, with no reference unless compared", () => {
    const total = overall(compareTo(CURRENT, []), false);

    assert.deepEqual(total, row(counts(11, 22, 33), null));
  });

  it("adds up the reference counts of the rows that have one", () => {
    const rows = compareTo(CURRENT, [
      file("A.java", 4, 5, 6),
      file("Gone.java", 100, 100, 100),
    ]);

    const total = overall(rows, true);

    assert.deepEqual(total, row(counts(11, 22, 33), counts(4, 5, 6)));
  });

  it("has an all-zero reference when no row has one", () => {
    const rows = compareTo(CURRENT, [file("Gone.java", 1, 1, 1)]);

    assert.deepEqual(overall(rows, true).reference, counts(0, 0));
  });
});

describe("change", () => {
  it("is the difference in percentage points", () => {
    // Subtracting the two shares as numbers gives 9.999999999999998.
    assert.equal(change(row(counts(9, 1), counts(8, 2)), strength), 10);
    assert.equal(change(row(counts(8, 2), counts(9, 1)), strength), -10);
  });

  it("is computed from the exact ratios and is not rounded", () => {
    const points = change(row(counts(2, 1), counts(1, 1)), strength);

    assert.equal(points, 100 / 6);
  });

  it("measures the metric it is given", () => {
    const compared = row(counts(1, 0, 1), counts(1, 0, 3));

    assert.equal(change(compared, coverage), 25);
    assert.equal(change(compared, strength), 0);
  });

  it("is null without a reference", () => {
    assert.equal(change(row(counts(1, 0), null), strength), null);
  });

  for (const [description, current, reference] of [
    ["current", counts(0, 0, 1), counts(1, 0)],
    ["reference", counts(1, 0), counts(0, 0, 1)],
  ] as const) {
    it(`is null when the ${description} ratio has a zero denominator`, () => {
      assert.equal(change(row(current, reference), strength), null);
    });
  }
});
