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
  bodyLimit,
  marker,
  upsert,
  type CommentClient,
  type PullRequestComment,
} from "../src/comment.ts";

const MARKER = "<!-- mutation-report pitest -->";

/** Records what `upsert` writes. */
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

describe("marker", () => {
  it("matches the marker on comments already posted", () => {
    assert.equal(marker("pitest"), "<!-- mutation-report pitest -->");
  });

  it("does not occur inside a longer header's marker", () => {
    assert.ok(!marker("pitest-nightly").includes(marker("pitest")));
  });
});

describe("bodyLimit", () => {
  for (const header of ["pitest", "pitest-nightly"]) {
    it(`fills a comment to GitHub's limit for the ${header} header`, async () => {
      const client = new FakeClient();

      await upsert(client, header, "x".repeat(bodyLimit(header)));

      assert.equal(client.created[0].length, 65_536);
    });
  }
});

describe("upsert", () => {
  it("creates a comment when none exists", async () => {
    const client = new FakeClient();

    const outcome = await upsert(client, "pitest", "tables");

    assert.equal(outcome, "created");
    assert.deepEqual(client.created, [
      `### Mutation Testing\n\ntables\n${MARKER}`,
    ]);
    assert.deepEqual(client.updated, []);
  });

  it("shows a header other than the default in the heading", async () => {
    const client = new FakeClient();

    await upsert(client, "pitest-nightly", "tables");

    assert.deepEqual(client.created, [
      "### Mutation Testing (pitest-nightly)\n\ntables\n<!-- mutation-report pitest-nightly -->",
    ]);
  });

  it("updates the existing comment", async () => {
    const client = new FakeClient({ comments: [comment(7)] });

    const outcome = await upsert(client, "pitest", "tables");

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

    const outcome = await upsert(client, "pitest", "tables");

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

      await assert.rejects(upsert(client, "pitest", "tables"), {
        message: `Failed to ${action} the "pitest" comment: Resource not accessible by integration. Check that the token has pull-requests: write; a fork pull request's token is read-only.`,
        cause,
      });
    });
  }

  it("explains a failure that is not an Error", async () => {
    const cause = "Resource not accessible by integration";
    const client = new FakeClient({ writeError: cause });

    await assert.rejects(upsert(client, "pitest", "tables"), {
      message: `Failed to create the "pitest" comment: Resource not accessible by integration. Check that the token has pull-requests: write; a fork pull request's token is read-only.`,
      cause,
    });
  });

  it("updates the existing comment to say there is nothing to report", async () => {
    const client = new FakeClient({ comments: [comment(7)] });

    const outcome = await upsert(client, "pitest", null);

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

    const outcome = await upsert(client, "pitest", null);

    assert.equal(outcome, "skipped");
    assert.deepEqual(client.created, []);
    assert.deepEqual(client.updated, []);
  });

  it("takes the first matching comment", async () => {
    const client = new FakeClient({ comments: [comment(1), comment(2)] });

    await upsert(client, "pitest", "tables");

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

      const outcome = await upsert(client, "pitest", "tables");

      assert.equal(outcome, "created");
      assert.deepEqual(client.updated, []);
    });
  }
});
