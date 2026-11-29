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

import {
  change,
  compareTo,
  coverage,
  overall,
  plainRows,
  strength,
  type FileRow,
  type Ratio,
  type Row,
} from "./compare.ts";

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

/** What `render` compares the files with. It is `empty` when the reports matching `pattern` hold no mutants. */
export type Reference =
  | { kind: "none" }
  | { kind: "empty"; pattern: string }
  | { kind: "files"; files: FileCounts[] };

/** The legend lines that hold for every layout. */
const COVERAGE_LINE =
  "**Mutation coverage**: the share of all mutants that the tests killed.";
const STRENGTH_LINE =
  "**Test strength**: the share of mutants reached by a test that the tests killed. It leaves out mutants in code that no test runs.";
const KILLED_LINE =
  "Killed mutants include those that timed out or caused an error, as PITest counts them.";

/** A table column to the right of the first, which names what each row describes. */
interface Column {
  header: string;
  align: "left" | "right";
  cell: (row: Row) => string;
}

/**
 * Builds a Column. Pass `cell` through here instead of writing an object literal: coverage names an arrow assigned to a
 * property after that property, and lcov rejects two functions with the same name in one file.
 */
function column(
  header: string,
  align: Column["align"],
  cell: Column["cell"],
): Column {
  return { header, align, cell };
}

/** What both tables show, and the bullet lines of the legend that explains it. */
interface Layout {
  columns: Column[];
  legend: string[];
}

/** How `render` formats the report. */
export interface RenderOptions {
  /** The lowest mutation coverage, as a percentage from 0 to 100, that gets 🟢. */
  threshold: number;
  /** The longest the report can be, in characters. */
  maxLength: number;
  /** What the comparison legend calls the source of the current results, as in "this run's value". */
  subject: "pull request" | "run";
}

/** The legend line that explains the circle, given the `threshold` as a percentage. */
function circleLine(threshold: number): string {
  return `🟢 means a mutation coverage of ${threshold}% or more, and 🔴 less than ${threshold}%.`;
}

function plainLayout(threshold: number): Layout {
  return {
    columns: [
      column("Mutation coverage", "left", (row) =>
        markedFraction(coverage(row.current), threshold),
      ),
      column("Test strength", "left", (row) => fraction(strength(row.current))),
    ],
    legend: [COVERAGE_LINE, STRENGTH_LINE, circleLine(threshold), KILLED_LINE],
  };
}

function comparisonLayout(
  threshold: number,
  subject: RenderOptions["subject"],
): Layout {
  return {
    columns: [
      ...comparisonColumns("Mutation coverage", coverage, threshold),
      ...comparisonColumns("Test strength", strength),
    ],
    legend: [
      COVERAGE_LINE,
      STRENGTH_LINE,
      `${circleLine(threshold)} In a comparison, the circle judges this ${subject}'s value.`,
      `\`80.0% → 90.0%\` shows the reference reports' value, then this ${subject}'s. A file not in the reference shows only its own value.`,
      "**Change**: the difference in percentage points, rounded to one decimal place. ⬆️ is an improvement, ⬇️ a decline, and ➖ a change that rounds to 0.0. `new` means the file is not in the reference, and `n/a` means one side had no mutants (Mutation coverage) or no mutant reached by a test (Test strength).",
      `The overall row's reference value counts only the files in this ${subject}'s results, so it can differ from the reference reports' own total.`,
      KILLED_LINE,
    ],
  };
}

const ALIGNMENT = { left: ":---", right: "---:" };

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
 * The repository URL and commit that `render` links files at. With a `pullRequest` payload, the commit is the pull
 * request's head, because a `pull_request` event's own SHA is a merge commit that GitHub can discard. Without one, the
 * commit is `sha`, the event's own.
 *
 * @throws Error if there is a `pullRequest` payload without a head SHA.
 */
export function linkTarget(
  serverUrl: string,
  repo: { owner: string; repo: string },
  pullRequest:
    { head?: { sha?: string }; [field: string]: unknown } | undefined,
  sha: string,
): { repositoryUrl: string; sha: string } {
  const commit = pullRequest === undefined ? sha : pullRequest.head?.sha;
  if (commit === undefined) {
    throw new Error("The pull_request event payload has no head SHA.");
  }
  return {
    repositoryUrl: `${serverUrl}/${repo.owner}/${repo.repo}`,
    sha: commit,
  };
}

/** Why there is no comparison when the reference reports matching `pattern` hold no mutants. */
export function emptyReferenceNote(pattern: string): string {
  return `No mutants were found in the reference reports matching \`${pattern}\`, so there is no comparison.`;
}

/**
 * Reads the `mutation-coverage-threshold` input, a percentage from 0 to 100 such as `80` or `72.5`.
 *
 * @throws Error if `input` is not digits with an optional decimal part, or is above 100.
 */
export function parseThreshold(input: string): number {
  const threshold = Number(input);
  if (!/^\d+(\.\d+)?$/.test(input) || threshold > 100) {
    throw new Error(
      `The mutation-coverage-threshold input must be a percentage from 0 to 100, not "${input}".`,
    );
  }
  return threshold;
}

/**
 * Renders the overall and per-file tables, or returns `null` when there are no mutants. A file with a path links its
 * name to the file, and a file without one shows its `source` as plain text. With a `files` reference, both tables
 * compare the files with it, joined as `compareTo` describes. With an `empty` one, there is no comparison, and a line
 * under the overall table says why.
 *
 * The Mutation coverage cell starts with 🟢 when the coverage in `files` is at least `options.threshold`, and with 🔴
 * otherwise. The legend of a comparison calls `files` this `options.subject`'s results.
 *
 * To fit within `options.maxLength`, it leaves out as few file rows as it can from the top of the table and adds a line
 * between the two tables saying how many. It omits the file table if no row remains. The overall row counts every file
 * in `files`. The output ends with a collapsed legend. The legend and the line about the reference are never left out
 * and count toward the length check. With every row left out, the result can still be longer than
 * `options.maxLength`.
 */
export function render(
  repositoryUrl: string,
  sha: string,
  files: FileCounts[],
  reference: Reference,
  options: RenderOptions,
): string | null {
  if (files.length === 0) {
    return null;
  }
  const compared = reference.kind === "files";
  const layout = compared
    ? comparisonLayout(options.threshold, options.subject)
    : plainLayout(options.threshold);
  const fileRows = compared
    ? compareTo(files, reference.files)
    : plainRows(files);
  const link = (path: string) =>
    `${repositoryUrl}/blob/${sha}/${encodePath(path)}`;
  const summary = [
    tableHeader("Overall", layout.columns),
    tableRow(overall(fileRows, compared), layout.columns, link),
  ].join("\n");
  const rows = fileRows
    .toSorted(byStrengthThenName)
    .map((row) => tableRow(row, layout.columns, link));
  const above =
    reference.kind === "empty"
      ? [summary, emptyReferenceNote(reference.pattern)]
      : [summary];
  return fit(above, rows, layout, options.maxLength);
}

/** Puts the file table under the `lead` blocks, leaving rows off its top as `render` describes. */
function fit(
  lead: string[],
  rows: string[],
  layout: Layout,
  maxLength: number,
): string {
  const fileHeader = tableHeader("File", layout.columns);
  const tail = `\n\n${legend(layout.legend)}`;
  // The length of the rows still kept, counting the newline before each one.
  let rowsLength = rows.reduce((sum, row) => sum + row.length + 1, 0);
  for (let dropped = 0; dropped < rows.length; dropped++) {
    const above = dropped === 0 ? lead : [...lead, omittedLine(dropped)];
    const top = [...above, fileHeader].join("\n\n");
    if (top.length + rowsLength + tail.length <= maxLength) {
      return [top, ...rows.slice(dropped)].join("\n") + tail;
    }
    rowsLength -= rows[dropped].length + 1;
  }
  return [...lead, omittedLine(rows.length)].join("\n\n") + tail;
}

/** The collapsed explanation below the tables. GitHub needs its blank lines to render the list as Markdown. */
function legend(lines: string[]): string {
  const bullets = lines.map((line) => `- ${line}`).join("\n");
  return `<details>\n<summary>About these numbers</summary>\n\n${bullets}\n\n</details>`;
}

function omittedLine(count: number): string {
  const subject =
    count === 1
      ? "One file with the highest test strength is"
      : `${count} files with the highest test strength are`;
  return `${subject} not shown, to keep the report within GitHub's size limit.`;
}

function byStrengthThenName(first: FileRow, second: FileRow): number {
  const a = share(strength(first.current));
  const b = share(strength(second.current));
  if (a !== b) {
    if (a === null) return 1;
    if (b === null) return -1;
    return b - a;
  }
  return (
    compare(fileName(first.label.source), fileName(second.label.source)) ||
    compare(first.label.source, second.label.source) ||
    comparePaths(first.label.path, second.label.path)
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

/** The ratio as a number from 0 to 1, or `null` when its denominator is zero. */
function share({ numerator, denominator }: Ratio): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

/**
 * 🟢 when the ratio is at least `threshold`, a percentage, and 🔴 otherwise, so it agrees with the rounded-down
 * `percent` of the same ratio.
 */
function mark({ numerator, denominator }: Ratio, threshold: number): string {
  // Dividing first rounds a ratio exactly at the threshold to the same number as the threshold. Multiplying the
  // threshold instead can round 64.4 * 250 above 16100 and fail a file at 64.4%.
  return (numerator * 100) / denominator >= threshold ? "🟢" : "🔴";
}

/** A percentage, rounded down to one decimal place, such as `83.3%`, or `n/a` when the denominator is zero. */
function percent({ numerator, denominator }: Ratio): string {
  return denominator === 0
    ? "n/a"
    : `${(Math.floor((numerator * 1000) / denominator) / 10).toFixed(1)}%`;
}

/** The percentage followed by its counts, such as `83.3% (5/6)` or `n/a (0/0)`. */
function fraction(ratio: Ratio): string {
  return `${percent(ratio)} (${ratio.numerator}/${ratio.denominator})`;
}

/** The circle for `threshold` and then the fraction, such as `🟢 83.3% (5/6)`. */
function markedFraction(ratio: Ratio, threshold: number): string {
  return `${mark(ratio, threshold)} ${fraction(ratio)}`;
}

/** @param threshold if given, the ratio cell puts the circle for this threshold before the current fraction */
function comparisonColumns(
  header: string,
  metric: (counts: Counts) => Ratio,
  threshold?: number,
): Column[] {
  return [
    column(header, "right", (row) => transition(row, metric, threshold)),
    column("Change", "left", (row) => changeCell(row, metric)),
  ];
}

/**
 * The reference's percentage and then the current fraction, such as `80.0% → 90.0% (9/10)`, or only the current fraction
 * without a reference. With a `threshold`, the circle comes before the current fraction, as in `80.0% → 🟢 90.0% (9/10)`.
 */
function transition(
  row: Row,
  metric: (counts: Counts) => Ratio,
  threshold?: number,
): string {
  const ratio = metric(row.current);
  const current =
    threshold === undefined
      ? fraction(ratio)
      : markedFraction(ratio, threshold);
  return row.reference === null
    ? current
    : `${percent(metric(row.reference))} → ${current}`;
}

/** The `change` rounded to one decimal place behind an arrow, `new` without a reference, or `n/a`. */
function changeCell(row: Row, metric: (counts: Counts) => Ratio): string {
  if (row.reference === null) {
    return "new";
  }
  const points = change(row, metric);
  if (points === null) {
    return "n/a";
  }
  // Rounding the size alone treats a rise and a fall of the same size alike.
  const tenths = Math.round(Math.abs(points) * 10);
  if (tenths === 0) {
    return "➖ 0.0";
  }
  const size = (tenths / 10).toFixed(1);
  return points > 0 ? `⬆️ +${size}` : `⬇️ -${size}`;
}

function tableHeader(first: string, columns: Column[]): string {
  const headers = tableLine([first, ...columns.map((column) => column.header)]);
  const alignments = columns.map((column) => ALIGNMENT[column.align]);
  return `${headers}\n|${[ALIGNMENT.left, ...alignments].join("|")}|`;
}

/** @param link the URL of a file, given its path from the repository root */
function tableRow(
  row: Row,
  columns: Column[],
  link: (path: string) => string,
): string {
  return tableLine([
    labelCell(row.label, link),
    ...columns.map((column) => column.cell(row)),
  ]);
}

function labelCell(
  label: Row["label"],
  link: (path: string) => string,
): string {
  if (label.kind === "overall") {
    return "All mutated classes";
  }
  return label.path === null
    ? label.source
    : `[${fileName(label.source)}](${link(label.path)})`;
}

/** An empty cell is a single space. */
function tableLine(cells: string[]): string {
  return `|${cells.map((cell) => (cell === "" ? " |" : ` ${cell} |`)).join("")}`;
}
