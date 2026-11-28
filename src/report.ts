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

/** The counts for one source file, named by its path from the repository root. */
export interface FileCounts extends Counts {
  path: string;
}

/** The lowest test strength that is marked as passing. */
const THRESHOLD = 0.8;

const parser = new XMLParser({
  ignoreAttributes: false,
  isArray: (name) => name === "mutation",
  parseTagValue: false,
});

/** Reads the mutants out of a report, throwing if the XML is malformed. */
export function parse(xml: string): Mutation[] {
  // Without validation the parser accepts a truncated report and returns part of it. The overload
  // is deprecated in favor of the fast-xml-validator package.
  const document = parser.parse(xml, true);
  // A report with no mutants has an empty root element, which has no `mutation` property.
  const mutations: Record<string, string>[] =
    document.mutations?.mutation ?? [];
  return mutations.map((mutation) => ({
    mutatedClass: mutation.mutatedClass,
    sourceFile: mutation.sourceFile,
    status: mutation["@_status"],
    detected: mutation["@_detected"] === "true",
  }));
}

/** Counts a module's mutants per source file, in the order the files first appear. */
export function tally(module: string, mutations: Mutation[]): FileCounts[] {
  const files = new Map<string, FileCounts>();
  for (const mutation of mutations) {
    // Foo$Inner keeps its package, since the nested class name has no dot.
    const lastDot = mutation.mutatedClass.lastIndexOf(".");
    // A class in the default package has no dot, and its file sits directly in the source root.
    const directory =
      lastDot === -1
        ? ""
        : `${mutation.mutatedClass.slice(0, lastDot).replaceAll(".", "/")}/`;
    const path = `${module}/src/main/java/${directory}${mutation.sourceFile}`;
    const counts = files.get(path) ?? {
      path,
      killed: 0,
      survived: 0,
      noCoverage: 0,
    };
    files.set(path, counts);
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
    | { head?: { sha?: string }; [field: string]: unknown }
    | undefined,
): { repositoryUrl: string; sha: string } {
  const sha = pullRequest?.head?.sha;
  if (sha === undefined) {
    throw new Error("The pull_request event payload has no head SHA.");
  }
  return { repositoryUrl: `${serverUrl}/${repo.owner}/${repo.repo}`, sha };
}

/** Renders the overall and per-file tables, or returns `null` when there are no mutants. */
export function render(
  repositoryUrl: string,
  sha: string,
  files: FileCounts[],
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
    const name = fileName(file.path);
    return `| [${name}](${repositoryUrl}/blob/${sha}/${file.path}) | ${cells(file)} |`;
  });
  return [
    header("Overall"),
    `| All changed classes | ${cells(total)} |`,
    "",
    header("File"),
    ...rows,
  ].join("\n");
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
    compare(fileName(first.path), fileName(second.path)) ||
    compare(first.path, second.path)
  );
}

function compare(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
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

/** A percentage followed by its fraction, such as `83.3% (5/6)`, or `n/a (0/0)` when the denominator is zero. */
function fraction(numerator: number, denominator: number): string {
  const shown =
    denominator === 0
      ? "n/a"
      : `${((numerator / denominator) * 100).toFixed(1)}%`;
  return `${shown} (${numerator}/${denominator})`;
}

function header(first: string): string {
  return `| ${first} | Mutation coverage | Test strength | |\n|:---|:---|:---|:---:|`;
}
