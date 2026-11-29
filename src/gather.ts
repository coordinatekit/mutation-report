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
import { glob, readFile } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * A report's text and its path as matched, which is relative to the root for a relative pattern, absolute for an
 * absolute one, and uses the platform's separators.
 */
export interface Report {
  path: string;
  xml: string;
}

/**
 * Reads every report matching `pattern` under `root`, in path order. A module that wrote no report
 * has no match, so it is skipped.
 */
export async function readReports(
  pattern: string,
  root: string,
): Promise<Report[]> {
  const paths = await Array.fromAsync(glob(pattern, { cwd: root }));
  return Promise.all(
    paths.sort().map(async (path) => ({
      path,
      xml: await readFile(resolve(root, path), "utf8"),
    })),
  );
}

/**
 * The paths of the `references` that are also among `reports`, as matched and in their order. Paths are the same when
 * they resolve against `root` to the same string. Such a file would be counted on both sides of the comparison.
 */
export function overlappingReports(
  reports: Report[],
  references: Report[],
  root: string,
): string[] {
  const reported = new Set(reports.map((report) => resolve(root, report.path)));
  return references
    .map((reference) => reference.path)
    .filter((path) => reported.has(resolve(root, path)));
}

/** Why the step fails when `paths`, the reference reports that also match `reports`, is not empty. */
export function overlapMessage(paths: string[]): string {
  const count =
    paths.length === 1 ? "1 does: " : `${paths.length} do, including `;
  return `Reference reports must not match \`reports\`, but ${count}${paths[0]}.`;
}
