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
import { join } from "node:path";

/**
 * A report's text, the module that wrote it, and its path as matched, which is relative to the root for a relative
 * pattern and uses the platform's separators.
 */
export interface Report {
  module: string;
  path: string;
  xml: string;
}

/**
 * Reads every report matching `pattern` under `root`, in path order. A module that wrote no report
 * has no match, so it is skipped. The module is the first segment of the report's path.
 */
export async function readReports(
  pattern: string,
  root: string,
): Promise<Report[]> {
  const paths = await Array.fromAsync(glob(pattern, { cwd: root }));
  return Promise.all(
    paths.sort().map(async (path) => ({
      module: path.split(/[\\/]/)[0],
      path,
      xml: await readFile(join(root, path), "utf8"),
    })),
  );
}
