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

/** GitHub rejects a longer comment. */
const MAX_LENGTH = 65_536;

/**
 * The hidden marker that identifies the comment for `header`. The closing ` -->` follows the header directly, so one
 * header's marker never occurs inside another's, such as `pitest` inside `pitest-nightly`.
 */
export function marker(header: string): string {
  return `<!-- mutation-report ${header} -->`;
}

/** The visible heading of the comment for `header`, which leaves out the default `pitest`. */
function heading(header: string): string {
  return header === "pitest"
    ? "### Mutation Testing"
    : `### Mutation Testing (${header})`;
}

/** The whole comment for `header`. A `null` body means there is nothing to report, and the comment says so. */
export function commentText(header: string, body: string | null): string {
  return `${heading(header)}\n\n${body ?? "Nothing to report for the latest push."}\n${marker(header)}`;
}

/** The longest body that `upsertComment` can post for `header`. */
export function bodyLimit(header: string): number {
  return MAX_LENGTH - commentText(header, "").length;
}

/** Why there are no tables when the reports matching `pattern` hold no mutants. */
function noMutantsNote(pattern: string): string {
  return `No mutants were found in the reports matching \`${pattern}\`.`;
}

/**
 * The job summary for `header`. It has no marker, since nothing looks a summary up again. A `null` body means the
 * reports matching `pattern` hold no mutants.
 */
export function summaryText(
  header: string,
  body: string | null,
  pattern: string,
): string {
  return `${heading(header)}\n\n${body ?? noMutantsNote(pattern)}\n`;
}
