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
import type { CommentClient, PullRequestComment } from "./comment.ts";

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
