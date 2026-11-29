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

/** One row for each of `files`, in their order, with no reference. */
export function plainRows(files: FileCounts[]): FileRow[] {
  return files.map((file) => ({
    label: { kind: "file", source: file.source, path: file.path },
    current: sum([file]),
    reference: null,
  }));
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

function sum(counts: Counts[]): Counts {
  const total: Counts = { killed: 0, survived: 0, noCoverage: 0 };
  for (const each of counts) {
    total.killed += each.killed;
    total.survived += each.survived;
    total.noCoverage += each.noCoverage;
  }
  return total;
}
