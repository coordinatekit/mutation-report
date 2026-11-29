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
import { XMLParser } from "fast-xml-parser";

/** One mutant from a PITest `mutations.xml` report. */
export interface Mutation {
  mutatedClass: string;
  sourceFile: string;
  status: string;
  detected: boolean;
}

/** Mutant counts by outcome. */
export interface Counts {
  killed: number;
  survived: number;
  noCoverage: number;
}

/**
 * The counts for one source file. The `source` is the file's package path and name, such as `org/example/Banner.java`,
 * and `path` is where it is in the repository, or `null` when it was not found, in which case its row has no link.
 */
export interface FileCounts extends Counts {
  source: string;
  path: string | null;
}

/**
 * Finds a source file, given its package path and name, such as `org/example/Banner.java`. It returns the file's path
 * from the repository root with `/` separators, or `null` when there is no single file to link.
 */
export type Locate = (source: string) => string | null;

/** The lowest test strength that is marked as passing. */
const THRESHOLD = 0.8;

/** The collapsed explanation below the tables. GitHub needs its blank lines to render the list as Markdown. */
const LEGEND = `<details>
<summary>About these numbers</summary>

- **Mutation coverage**: the share of all mutants that the tests killed.
- **Test strength**: the share of mutants reached by a test that the tests killed. It leaves out mutants in code that no test runs.
- 🍏 means a test strength of ${THRESHOLD * 100}% or more. 🍎 means less than ${THRESHOLD * 100}%, or no mutant was reached.
- Killed mutants include those that timed out or caused an error, as PITest counts them.

</details>`;

const parser = new XMLParser({
  ignoreAttributes: false,
  isArray: (name) => name === "mutation",
  parseTagValue: false,
});

/**
 * Reads the mutants out of a report.
 *
 * @throws Error if the XML is malformed, `<mutations>` is not the only top-level element, or a mutant has a missing
 * or empty `mutatedClass`, `sourceFile`, `status`, or `detected`. The message starts with `path`.
 */
export function parse(xml: string, path: string): Mutation[] {
  try {
    return readMutations(xml);
  } catch (error) {
    const { message } = error as Error;
    throw new Error(`${path}: ${message}`, { cause: error });
  }
}

function readMutations(xml: string): Mutation[] {
  // Without validation the parser accepts a truncated report and returns part of it. The overload
  // is deprecated in favor of the fast-xml-validator package.
  const document = parser.parse(xml, true);
  checkRoot(document);
  // An empty root element parses to an empty string, which has no `mutation` property.
  const mutations: Record<string, unknown>[] =
    document.mutations.mutation ?? [];
  return mutations.map((mutation, index) => {
    const read = (key: string, field: string) =>
      requireText(mutation[key], index + 1, field);
    return {
      mutatedClass: read("mutatedClass", "<mutatedClass>"),
      sourceFile: read("sourceFile", "<sourceFile>"),
      status: read("@_status", "status attribute"),
      detected: read("@_detected", "detected attribute") === "true",
    };
  });
}

function checkRoot(document: Record<string, unknown>): void {
  // The XML declaration and processing instructions have keys that start with `?`.
  const roots = Object.keys(document).filter((key) => !key.startsWith("?"));
  if (!Object.hasOwn(document, "mutations")) {
    throw new Error(
      `Not a PITest report: the root element is <${roots[0]}>, not <mutations>.`,
    );
  }
  // A repeated top-level element parses to an array under one key.
  if (roots.length > 1 || Array.isArray(document.mutations)) {
    throw new Error(
      "Not a PITest report: <mutations> must be the only top-level element.",
    );
  }
}

function requireText(value: unknown, number: number, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Mutation ${number} has no ${field}.`);
  }
  return value;
}

/**
 * Counts a report's mutants per source file, in the order the files first appear. It calls `locate` once for each
 * file to find its path in the repository.
 */
export function tally(mutations: Mutation[], locate: Locate): FileCounts[] {
  const files = new Map<string, FileCounts>();
  for (const mutation of mutations) {
    // Foo$Inner keeps its package, since the nested class name has no dot.
    const lastDot = mutation.mutatedClass.lastIndexOf(".");
    // A class in the default package has no dot, and its file sits directly in the source root.
    const directory =
      lastDot === -1
        ? ""
        : `${mutation.mutatedClass.slice(0, lastDot).replaceAll(".", "/")}/`;
    const source = `${directory}${mutation.sourceFile}`;
    let counts = files.get(source);
    if (counts === undefined) {
      counts = {
        source,
        path: locate(source),
        killed: 0,
        survived: 0,
        noCoverage: 0,
      };
      files.set(source, counts);
    }
    if (mutation.detected) {
      counts.killed++;
    } else if (mutation.status === "NO_COVERAGE") {
      counts.noCoverage++;
    } else {
      counts.survived++;
    }
  }
  return [...files.values()];
}

/**
 * The repository URL and commit that `render` links files at. The commit is the pull request's head, because the
 * event's own SHA is a merge commit that GitHub can discard.
 */
export function linkTarget(
  serverUrl: string,
  repo: { owner: string; repo: string },
  pullRequest:
    { head?: { sha?: string }; [field: string]: unknown } | undefined,
): { repositoryUrl: string; sha: string } {
  const sha = pullRequest?.head?.sha;
  if (sha === undefined) {
    throw new Error("The pull_request event payload has no head SHA.");
  }
  return { repositoryUrl: `${serverUrl}/${repo.owner}/${repo.repo}`, sha };
}

/**
 * Renders the overall and per-file tables, or returns `null` when there are no mutants. A file with a path links its
 * name to the file, and a file without one shows its `source` as plain text. To fit within `maxLength`, it
 * leaves out as few file rows as it can from the top of the table and adds a line between the two tables saying how
 * many. It omits the file table if no row remains. The overall row counts every file. The output ends with a collapsed
 * legend, which is never left out and counts toward the length check. With every row left out, the result can still be
 * longer than `maxLength`.
 */
export function render(
  repositoryUrl: string,
  sha: string,
  files: FileCounts[],
  maxLength: number,
): string | null {
  if (files.length === 0) {
    return null;
  }
  const total: Counts = { killed: 0, survived: 0, noCoverage: 0 };
  for (const file of files) {
    total.killed += file.killed;
    total.survived += file.survived;
    total.noCoverage += file.noCoverage;
  }
  const rows = files.toSorted(byStrengthThenName).map((file) => {
    const shown =
      file.path === null
        ? file.source
        : `[${fileName(file.source)}](${repositoryUrl}/blob/${sha}/${encodePath(file.path)})`;
    return `| ${shown} | ${cells(file)} |`;
  });
  const overall = `${tableHeader("Overall")}\n| All mutated classes | ${cells(total)} |`;
  return fit(overall, rows, maxLength);
}

/** Puts the file table under `overall`, leaving rows off its top as `render` describes. */
function fit(overall: string, rows: string[], maxLength: number): string {
  const tail = `\n\n${LEGEND}`;
  // The length of the rows still kept, counting the newline before each one.
  let rowsLength = rows.reduce((sum, row) => sum + row.length + 1, 0);
  for (let dropped = 0; dropped < rows.length; dropped++) {
    const above = dropped === 0 ? [overall] : [overall, omittedLine(dropped)];
    const top = [...above, tableHeader("File")].join("\n\n");
    if (top.length + rowsLength + tail.length <= maxLength) {
      return [top, ...rows.slice(dropped)].join("\n") + tail;
    }
    rowsLength -= rows[dropped].length + 1;
  }
  return `${overall}\n\n${omittedLine(rows.length)}${tail}`;
}

function omittedLine(count: number): string {
  const subject =
    count === 1
      ? "One file with the highest test strength is"
      : `${count} files with the highest test strength are`;
  return `${subject} not shown, to keep the comment within GitHub's size limit.`;
}

function byStrengthThenName(first: FileCounts, second: FileCounts): number {
  const a = strength(first);
  const b = strength(second);
  if (a !== b) {
    if (a === null) return 1;
    if (b === null) return -1;
    return b - a;
  }
  return (
    compare(fileName(first.source), fileName(second.source)) ||
    compare(first.source, second.source) ||
    comparePaths(first.path, second.path)
  );
}

/** Orders by path, with `null` after any path. */
function comparePaths(first: string | null, second: string | null): number {
  if (first === null || second === null) {
    return Number(first === null) - Number(second === null);
  }
  return compare(first, second);
}

function compare(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
}

/** Percent-encodes each segment of a path for a Markdown link destination, including `(` and `)`. */
function encodePath(path: string): string {
  return path
    .split("/")
    .map(encodeURIComponent)
    .join("/")
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Killed over killed plus survived, or `null` when no mutant was covered. */
function strength(counts: Counts): number | null {
  const covered = counts.killed + counts.survived;
  return covered === 0 ? null : counts.killed / covered;
}

function cells(counts: Counts): string {
  const covered = counts.killed + counts.survived;
  const coverage = fraction(counts.killed, covered + counts.noCoverage);
  const ratio = strength(counts);
  const mark = ratio !== null && ratio >= THRESHOLD ? "🍏" : "🍎";
  return `${coverage} | ${fraction(counts.killed, covered)} | ${mark}`;
}

/**
 * A percentage, rounded down to one decimal place, followed by its fraction, such as `83.3% (5/6)`, or `n/a (0/0)` when
 * the denominator is zero.
 */
function fraction(numerator: number, denominator: number): string {
  const shown =
    denominator === 0
      ? "n/a"
      : `${(Math.floor((numerator * 1000) / denominator) / 10).toFixed(1)}%`;
  return `${shown} (${numerator}/${denominator})`;
}

function tableHeader(first: string): string {
  return `| ${first} | Mutation coverage | Test strength | |\n|:---|:---|:---|:---:|`;
}
