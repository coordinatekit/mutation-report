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
import type { Counts, FileCounts } from "./report.ts";

/** A share of mutants, kept as its two counts. A zero `denominator` means there is no share to show. */
export interface Ratio {
  numerator: number;
  denominator: number;
}

/** What a table row describes: every file together, or one source file, with `source` and `path` as in `FileCounts`. */
export type Label =
  { kind: "overall" } | { kind: "file"; source: string; path: string | null };

/** The counts behind one table row. Everything the row shows is computed from them. */
export interface Row {
  label: Label;
  current: Counts;
  /** The counts to compare `current` with, or `null` when there is nothing to compare it with. */
  reference: Counts | null;
}

/** A row for one source file. */
export type FileRow = Row & { label: Extract<Label, { kind: "file" }> };

/** Killed mutants out of all mutants. */
export function coverage(counts: Counts): Ratio {
  return {
    numerator: counts.killed,
    denominator: counts.killed + counts.survived + counts.noCoverage,
  };
}

/** Killed mutants out of killed and survived. */
export function strength(counts: Counts): Ratio {
  return {
    numerator: counts.killed,
    denominator: counts.killed + counts.survived,
  };
}

/**
 * How far `metric` moved from the reference counts to the current ones, in percentage points and not rounded. It is
 * `null` when there is no reference or either ratio has a zero denominator.
 */
export function change(
  row: Row,
  metric: (counts: Counts) => Ratio,
): number | null {
  if (row.reference === null) {
    return null;
  }
  const after = metric(row.current);
  const before = metric(row.reference);
  if (after.denominator === 0 || before.denominator === 0) {
    return null;
  }
  // Cross-multiplying leaves one division, so 80% to 90% is exactly 10.
  const difference =
    after.numerator * before.denominator - before.numerator * after.denominator;
  return (difference * 100) / (after.denominator * before.denominator);
}

/** One row for each of `files`, in their order, with no reference. */
export function plainRows(files: FileCounts[]): FileRow[] {
  return files.map((file) => ({
    label: { kind: "file", source: file.source, path: file.path },
    current: sum([file]),
    reference: null,
  }));
}

/**
 * One row for each source in `current`, in the order the sources first appear. Its reference adds up the counts for that
 * source in `reference`, or is `null` when there are none, and sources found only in `reference` are left out. Files in
 * `current` that share a source become one row with their counts added up. That row has their path if they all have the
 * same one, and `null` otherwise.
 */
export function compareTo(
  current: FileCounts[],
  reference: FileCounts[],
): FileRow[] {
  const references = mergeBySource(reference);
  return plainRows([...mergeBySource(current).values()]).map((row) => {
    const match = references.get(row.label.source);
    return { ...row, reference: match === undefined ? null : sum([match]) };
  });
}

/**
 * The overall row, which adds up the counts of `rows`.
 *
 * @param compared whether the row has a reference. If so, it adds up the rows that have one, and its reference counts
 *   are all zero when none does.
 */
export function overall(rows: Row[], compared: boolean): Row {
  return {
    label: { kind: "overall" },
    current: sum(rows.map((row) => row.current)),
    reference: compared
      ? sum(rows.flatMap((row) => row.reference ?? []))
      : null,
  };
}

function mergeBySource(files: FileCounts[]): Map<string, FileCounts> {
  const merged = new Map<string, FileCounts>();
  for (const file of files) {
    const earlier = merged.get(file.source);
    merged.set(
      file.source,
      earlier === undefined
        ? file
        : {
            source: file.source,
            path: earlier.path === file.path ? file.path : null,
            ...sum([earlier, file]),
          },
    );
  }
  return merged;
}

function sum(counts: Counts[]): Counts {
  const total: Counts = { killed: 0, survived: 0, noCoverage: 0 };
  for (const each of counts) {
    total.killed += each.killed;
    total.survived += each.survived;
    total.noCoverage += each.noCoverage;
  }
  return total;
}
