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

import { bodyLimit, commentText, marker, summaryText } from "../src/output.ts";

const PATTERN = "**/build/reports/pitest/mutations.xml";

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
    it(`fills a comment to GitHub's limit for the ${header} header`, () => {
      const text = commentText(header, "x".repeat(bodyLimit(header)));

      assert.equal(text.length, 65_536);
    });
  }
});

describe("commentText", () => {
  it("puts the body between the default heading and the marker", () => {
    assert.equal(
      commentText("pitest", "tables"),
      "### Mutation Testing\n\ntables\n<!-- mutation-report pitest -->",
    );
  });

  it("shows a header other than the default in the heading", () => {
    assert.equal(
      commentText("pitest-nightly", "tables"),
      "### Mutation Testing (pitest-nightly)\n\ntables\n<!-- mutation-report pitest-nightly -->",
    );
  });

  it("says there is nothing to report without a body", () => {
    assert.equal(
      commentText("pitest", null),
      "### Mutation Testing\n\nNothing to report for the latest push.\n<!-- mutation-report pitest -->",
    );
  });
});

describe("summaryText", () => {
  it("puts the body under the heading, without a marker", () => {
    assert.equal(
      summaryText("pitest", "tables", PATTERN),
      "### Mutation Testing\n\ntables\n",
    );
  });

  it("shows a header other than the default in the heading", () => {
    assert.equal(
      summaryText("pitest-nightly", "tables", PATTERN),
      "### Mutation Testing (pitest-nightly)\n\ntables\n",
    );
  });

  it("names the reports glob when there are no mutants", () => {
    assert.equal(
      summaryText("pitest", null, PATTERN),
      "### Mutation Testing\n\nNo mutants were found in the reports matching `**/build/reports/pitest/mutations.xml`.\n",
    );
  });
});
