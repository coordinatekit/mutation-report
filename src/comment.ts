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

/** A comment on the pull request. */
export interface PullRequestComment {
  id: number;
  body: string;
  author: string;
  minimized: boolean;
}

/** The operations on one pull request's comments. */
export interface CommentClient {
  /** The login the token acts as, which for an app token ends in `[bot]`. */
  viewer(): Promise<string>;
  /** Every comment, oldest first. */
  list(): Promise<PullRequestComment[]>;
  create(body: string): Promise<void>;
  update(id: number, body: string): Promise<void>;
}

export type Outcome = "created" | "updated" | "skipped";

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

function assemble(header: string, body: string): string {
  return `${heading(header)}\n\n${body}\n${marker(header)}`;
}

/** The longest body that `upsert` can post for `header`. */
export function bodyLimit(header: string): number {
  return MAX_LENGTH - assemble(header, "").length;
}

/**
 * Posts `body` in the comment for `header`. A `null` body means there is nothing to report:
 * an existing comment is updated to say so, and no new comment is created.
 */
export async function upsert(
  client: CommentClient,
  header: string,
  body: string | null,
): Promise<Outcome> {
  const tag = marker(header);
  // A comment's author login leaves off the suffix that the viewer login has.
  const login = (await client.viewer()).replace("[bot]", "");
  const previous = (await client.list()).find(
    (comment) =>
      comment.author === login &&
      !comment.minimized &&
      comment.body.includes(tag),
  );
  if (previous === undefined && body === null) {
    return "skipped";
  }
  const text = assemble(
    header,
    body ?? "Nothing to report for the latest push.",
  );
  try {
    if (previous === undefined) {
      await client.create(text);
      return "created";
    }
    await client.update(previous.id, text);
    return "updated";
  } catch (error) {
    const action = previous === undefined ? "create" : "update";
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to ${action} the "${header}" comment: ${message}. Check that the token has pull-requests: write; a fork pull request's token is read-only.`,
      { cause: error },
    );
  }
}
