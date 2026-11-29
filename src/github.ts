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
import { commentText, marker } from "./output.ts";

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

/**
 * Posts `body` in the comment for `header`. A `null` body means there is nothing to report:
 * an existing comment is updated to say so, and no new comment is created.
 */
export async function upsertComment(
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
  const text = commentText(header, body);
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

/** The parts of Octokit that the comment client calls. */
export interface GitHubApi {
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
  rest: {
    issues: {
      createComment(params: {
        owner: string;
        repo: string;
        issue_number: number;
        body: string;
      }): Promise<unknown>;
      updateComment(params: {
        owner: string;
        repo: string;
        comment_id: number;
        body: string;
      }): Promise<unknown>;
    };
  };
}

/** One page of the comment query. */
interface CommentPage {
  repository: {
    pullRequest: {
      comments: {
        nodes: {
          databaseId: number;
          body: string;
          author: { login: string } | null;
          isMinimized: boolean;
        }[];
        pageInfo: { endCursor: string | null; hasNextPage: boolean };
      };
    };
  };
}

/** The lookup uses GraphQL because REST does not say whether a comment is minimized. */
export function commentClient(
  api: GitHubApi,
  pr: { owner: string; repo: string; number: number },
): CommentClient {
  const { owner, repo, number } = pr;
  return {
    async viewer() {
      const data = await api.graphql<{ viewer: { login: string } }>(
        "query { viewer { login } }",
      );
      return data.viewer.login;
    },
    async list() {
      const comments: PullRequestComment[] = [];
      let after: string | null = null;
      let hasNextPage = true;
      while (hasNextPage) {
        const data: CommentPage = await api.graphql<CommentPage>(
          `query($owner: String!, $repo: String!, $number: Int!, $after: String) {
            repository(owner: $owner, name: $repo) {
              pullRequest(number: $number) {
                comments(first: 100, after: $after) {
                  nodes { databaseId body author { login } isMinimized }
                  pageInfo { endCursor hasNextPage }
                }
              }
            }
          }`,
          { owner, repo, number, after },
        );
        const page = data.repository.pullRequest.comments;
        comments.push(
          ...page.nodes.map((node) => ({
            id: node.databaseId,
            body: node.body,
            author: node.author?.login ?? "",
            minimized: node.isMinimized,
          })),
        );
        ({ endCursor: after, hasNextPage } = page.pageInfo);
      }
      return comments;
    },
    async create(body) {
      await api.rest.issues.createComment({
        owner,
        repo,
        issue_number: number,
        body,
      });
    },
    async update(id, body) {
      await api.rest.issues.updateComment({
        owner,
        repo,
        comment_id: id,
        body,
      });
    },
  };
}
