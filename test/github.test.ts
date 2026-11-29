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

import {
  commentClient,
  upsertComment,
  type CommentClient,
  type GitHubApi,
  type PullRequestComment,
} from "../src/github.ts";

const PR = { owner: "octo-org", repo: "widgets", number: 42 };

const MARKER = "<!-- mutation-report pitest -->";

/** Records what `upsertComment` writes. */
class FakeClient implements CommentClient {
  readonly created: string[] = [];
  readonly updated: { id: number; body: string }[] = [];
  private readonly comments: PullRequestComment[];
  private readonly login: string;
  private readonly writeError: unknown;

  constructor({
    comments = [],
    login = "github-actions[bot]",
    writeError,
  }: {
    comments?: PullRequestComment[];
    login?: string;
    writeError?: unknown;
  } = {}) {
    this.comments = comments;
    this.login = login;
    this.writeError = writeError;
  }

  async viewer(): Promise<string> {
    return this.login;
  }

  async list(): Promise<PullRequestComment[]> {
    return this.comments;
  }

  async create(body: string): Promise<void> {
    if (this.writeError !== undefined) {
      throw this.writeError;
    }
    this.created.push(body);
  }

  async update(id: number, body: string): Promise<void> {
    if (this.writeError !== undefined) {
      throw this.writeError;
    }
    this.updated.push({ id, body });
  }
}

function comment(
  id: number,
  overrides: Partial<PullRequestComment> = {},
): PullRequestComment {
  return {
    id,
    body: `earlier\n${MARKER}`,
    author: "github-actions",
    minimized: false,
    ...overrides,
  };
}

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

describe("upsertComment", () => {
  it("creates a comment when none exists", async () => {
    const client = new FakeClient();

    const outcome = await upsertComment(client, "pitest", "tables");

    assert.equal(outcome, "created");
    assert.deepEqual(client.created, [
      `### Mutation Testing\n\ntables\n${MARKER}`,
    ]);
    assert.deepEqual(client.updated, []);
  });

  it("shows a header other than the default in the heading", async () => {
    const client = new FakeClient();

    await upsertComment(client, "pitest-nightly", "tables");

    assert.deepEqual(client.created, [
      "### Mutation Testing (pitest-nightly)\n\ntables\n<!-- mutation-report pitest-nightly -->",
    ]);
  });

  it("updates the existing comment", async () => {
    const client = new FakeClient({ comments: [comment(7)] });

    const outcome = await upsertComment(client, "pitest", "tables");

    assert.equal(outcome, "updated");
    assert.deepEqual(client.updated, [
      { id: 7, body: `### Mutation Testing\n\ntables\n${MARKER}` },
    ]);
    assert.deepEqual(client.created, []);
  });

  it("updates a comment whose author is the viewer's exact login", async () => {
    const client = new FakeClient({
      comments: [comment(7, { author: "octocat" })],
      login: "octocat",
    });

    const outcome = await upsertComment(client, "pitest", "tables");

    assert.equal(outcome, "updated");
    assert.deepEqual(
      client.updated.map((update) => update.id),
      [7],
    );
    assert.deepEqual(client.created, []);
  });

  for (const [action, comments] of [
    ["create", []],
    ["update", [comment(7)]],
  ] as const) {
    it(`explains a failure to ${action} the comment`, async () => {
      const cause = new Error("Resource not accessible by integration");
      const client = new FakeClient({
        comments: [...comments],
        writeError: cause,
      });

      await assert.rejects(upsertComment(client, "pitest", "tables"), {
        message: `Failed to ${action} the "pitest" comment: Resource not accessible by integration. Check that the token has pull-requests: write; a fork pull request's token is read-only.`,
        cause,
      });
    });
  }

  it("explains a failure that is not an Error", async () => {
    const cause = "Resource not accessible by integration";
    const client = new FakeClient({ writeError: cause });

    await assert.rejects(upsertComment(client, "pitest", "tables"), {
      message: `Failed to create the "pitest" comment: Resource not accessible by integration. Check that the token has pull-requests: write; a fork pull request's token is read-only.`,
      cause,
    });
  });

  it("updates the existing comment to say there is nothing to report", async () => {
    const client = new FakeClient({ comments: [comment(7)] });

    const outcome = await upsertComment(client, "pitest", null);

    assert.equal(outcome, "updated");
    assert.deepEqual(client.updated, [
      {
        id: 7,
        body: `### Mutation Testing\n\nNothing to report for the latest push.\n${MARKER}`,
      },
    ]);
  });

  it("skips when there is nothing to report and no comment", async () => {
    const client = new FakeClient();

    const outcome = await upsertComment(client, "pitest", null);

    assert.equal(outcome, "skipped");
    assert.deepEqual(client.created, []);
    assert.deepEqual(client.updated, []);
  });

  it("takes the first matching comment", async () => {
    const client = new FakeClient({ comments: [comment(1), comment(2)] });

    await upsertComment(client, "pitest", "tables");

    assert.deepEqual(
      client.updated.map((update) => update.id),
      [1],
    );
  });

  for (const [description, overrides] of [
    ["another author's comment", { author: "octocat" }],
    ["a minimized comment", { minimized: true }],
    [
      "a comment with another header's marker",
      { body: "<!-- mutation-report pitest-nightly -->" },
    ],
  ] as const) {
    it(`ignores ${description}`, async () => {
      const client = new FakeClient({ comments: [comment(1, overrides)] });

      const outcome = await upsertComment(client, "pitest", "tables");

      assert.equal(outcome, "created");
      assert.deepEqual(client.updated, []);
    });
  }
});
