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
import { execFile } from "node:child_process";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import type { Locate } from "./report.ts";

const run = promisify(execFile);

/**
 * Lists the files git tracks in the repository checked out at `root`, by their paths from `root` with `/` separators.
 *
 * @throws Error if git fails, such as when `root` is not in a git repository.
 */
export async function listTrackedFiles(root: string): Promise<string[]> {
  const { stdout } = await run("git", ["ls-files", "-z"], {
    cwd: root,
    maxBuffer: Infinity,
  });
  // Each path ends with a NUL, so the last element is empty.
  const files = stdout.split("\0");
  files.pop();
  return files;
}

/**
 * Finds source files among `files`, the repository's paths from `root`, for the report at `reportPath`. Starting at the
 * report's folder and moving up one parent at a time, it stops at the first folder holding a file whose path ends with
 * the source's whole segments. Of the matches there, it picks the one with the fewest folders, and finds nothing when
 * two or more tie. A report outside `root` searches the whole repository.
 */
export function sourceLocator(
  root: string,
  files: string[],
): (reportPath: string) => Locate {
  const byName = new Map<string, string[]>();
  for (const file of files) {
    const name = baseName(file);
    const named = byName.get(name) ?? [];
    named.push(file);
    byName.set(name, named);
  }
  return (reportPath) => {
    const folders = foldersAbove(root, reportPath);
    return (source) => {
      const matches = (byName.get(baseName(source)) ?? []).filter(
        (file) => file === source || file.endsWith(`/${source}`),
      );
      for (const folder of folders) {
        const inFolder = matches.filter(
          (file) => folder === "" || file.startsWith(`${folder}/`),
        );
        if (inFolder.length > 0) {
          return shallowest(inFolder);
        }
      }
      return null;
    };
  };
}

/** The report's folder and each of its parents up to the root, which is `""`, deepest first. */
function foldersAbove(root: string, reportPath: string): string[] {
  const fromRoot = relative(root, resolve(root, reportPath));
  if (
    isAbsolute(fromRoot) ||
    fromRoot === ".." ||
    fromRoot.startsWith(`..${sep}`)
  ) {
    return [""];
  }
  const segments = fromRoot.split(sep);
  segments.pop();
  const folders: string[] = [];
  for (let length = segments.length; length >= 0; length--) {
    folders.push(segments.slice(0, length).join("/"));
  }
  return folders;
}

/** The file with the fewest folders, or `null` when two or more tie for fewest. */
function shallowest(files: string[]): string | null {
  const depth = (file: string) => file.split("/").length;
  const fewest = Math.min(...files.map(depth));
  const found = files.filter((file) => depth(file) === fewest);
  return found.length === 1 ? found[0] : null;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}
