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
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { commentClient, type GitHubApi } from "../src/github.ts";

const PR = { owner: "octo-org", repo: "widgets", number: 42 };

/** Serves queued GraphQL pages and records every call. */
class FakeApi implements GitHubApi {
  readonly queries: {
    query: string;
    variables: Record<string, unknown> | undefined;
  }[] = [];
  readonly created: object[] = [];
  readonly updated: object[] = [];
  private readonly pages: unknown[];

  constructor(...pages: unknown[]) {
    this.pages = pages;
  }

  async graphql<T>(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<T> {
    this.queries.push({ query, variables });
    return this.pages.shift() as T;
  }

  readonly rest: GitHubApi["rest"] = {
    issues: {
      createComment: async (params) => {
        this.created.push(params);
      },
      updateComment: async (params) => {
        this.updated.push(params);
      },
    },
  };
}

function node(
  databaseId: number,
  overrides: { author?: { login: string } | null; isMinimized?: boolean } = {},
) {
  return {
    databaseId,
    body: `body ${databaseId}`,
    author: { login: "octocat" },
    isMinimized: false,
    ...overrides,
  };
}

function page(
  nodes: ReturnType<typeof node>[],
  endCursor: string | null,
  hasNextPage: boolean,
) {
  return {
    repository: {
      pullRequest: {
        comments: { nodes, pageInfo: { endCursor, hasNextPage } },
      },
    },
  };
}

describe("commentClient", () => {
  it("follows the cursor across pages", async () => {
    const api = new FakeApi(
      page([node(1), node(2)], "c1", true),
      page([node(3)], "c2", false),
    );

    const comments = await commentClient(api, PR).list();

    assert.deepEqual(
      api.queries.map((call) => call.variables?.after),
      [null, "c1"],
    );
    assert.deepEqual(
      comments.map((comment) => comment.id),
      [1, 2, 3],
    );
  });

  it("maps each node to a comment", async () => {
    const api = new FakeApi(
      page(
        [node(1, { isMinimized: true }), node(2, { author: null })],
        null,
        false,
      ),
    );

    const comments = await commentClient(api, PR).list();

    assert.deepEqual(comments, [
      { id: 1, body: "body 1", author: "octocat", minimized: true },
      { id: 2, body: "body 2", author: "", minimized: false },
    ]);
  });

  it("queries the given pull request", async () => {
    const api = new FakeApi(page([], null, false));

    await commentClient(api, PR).list();

    assert.deepEqual(api.queries[0].variables, { ...PR, after: null });
  });

  it("returns the login of the authenticated viewer", async () => {
    const api = new FakeApi({ viewer: { login: "octocat" } });

    const login = await commentClient(api, PR).viewer();

    assert.equal(login, "octocat");
    assert.equal(api.queries[0].query, "query { viewer { login } }");
  });

  it("creates a comment on the pull request", async () => {
    const api = new FakeApi();

    await commentClient(api, PR).create("b");

    assert.deepEqual(api.created, [
      { owner: "octo-org", repo: "widgets", issue_number: 42, body: "b" },
    ]);
    assert.deepEqual(api.updated, []);
  });

  it("updates the comment with the given id", async () => {
    const api = new FakeApi();

    await commentClient(api, PR).update(7, "b");

    assert.deepEqual(api.updated, [
      { owner: "octo-org", repo: "widgets", comment_id: 7, body: "b" },
    ]);
    assert.deepEqual(api.created, []);
  });
});
