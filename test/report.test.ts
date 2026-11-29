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
  emptyReferenceNote,
  linkTarget,
  parse,
  parseThreshold,
  render,
  tally,
  type FileCounts,
  type Mutation,
  type Reference,
} from "../src/report.ts";

/** Shaped like PITest's output, which quotes attributes with `'` and escapes `<init>`. */
function mutationXml(status: string, detected: boolean): string {
  return `<mutation detected='${detected}' status='${status}' numberOfTestsRun='1'>
        <sourceFile>Banner.java</sourceFile>
        <mutatedClass>org.example.Banner</mutatedClass>
        <mutatedMethod>&lt;init&gt;</mutatedMethod>
    </mutation>`;
}

function reportXml(...mutations: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mutations partial="true">\n${mutations.join("\n")}\n</mutations>\n`;
}

const PATH = "app/build/reports/pitest/mutations.xml";

const LEGEND = `<details>
<summary>About these numbers</summary>

- **Mutation coverage**: the share of all mutants that the tests killed.
- **Test strength**: the share of mutants reached by a test that the tests killed. It leaves out mutants in code that no test runs.
- 🟢 means a mutation coverage of 80% or more, and 🔴 less than 80%.
- Killed mutants include those that timed out or caused an error, as PITest counts them.

</details>`;

const COMPARISON_LEGEND = `<details>
<summary>About these numbers</summary>

- **Mutation coverage**: the share of all mutants that the tests killed.
- **Test strength**: the share of mutants reached by a test that the tests killed. It leaves out mutants in code that no test runs.
- 🟢 means a mutation coverage of 80% or more, and 🔴 less than 80%. In a comparison, the circle judges this pull request's value.
- \`80.0% → 90.0%\` shows the reference reports' value, then this pull request's. A file not in the reference shows only its own value.
- **Change**: the difference in percentage points, rounded to one decimal place. ⬆️ is an improvement, ⬇️ a decline, and ➖ a change that rounds to 0.0. \`new\` means the file is not in the reference, and \`n/a\` means one side had no mutants (Mutation coverage) or no mutant reached by a test (Test strength).
- The overall row's reference value counts only the files in this pull request's results, so it can differ from the reference reports' own total.
- Killed mutants include those that timed out or caused an error, as PITest counts them.

</details>`;

/** A report with one complete mutant, with `search` in it replaced. */
function alteredXml(search: string | RegExp, replacement: string): string {
  const complete = mutationXml("KILLED", true);
  const altered = complete.replace(search, replacement);
  assert.notEqual(altered, complete);
  return reportXml(altered);
}

function mutation(mutatedClass: string, sourceFile: string): Mutation {
  return { mutatedClass, sourceFile, status: "KILLED", detected: true };
}

/** Finds every source in the `app` module's Java source root. */
function locate(source: string): string {
  return `app/src/main/java/${source}`;
}

function file(
  name: string,
  killed: number,
  survived: number,
  noCoverage = 0,
): FileCounts {
  const source = `org/example/${name}`;
  return { source, path: locate(source), killed, survived, noCoverage };
}

function renderComment(
  files: FileCounts[],
  reference: Reference = { kind: "none" },
  maxLength = Infinity,
  threshold = 80,
): string | null {
  return render(
    "https://github.com/owner/repository",
    "abc123",
    files,
    reference,
    { threshold, maxLength, subject: "pull request" },
  );
}

function row(lines: string[], name: string): string {
  const found = lines.find((line) => line.includes(name));
  assert.ok(found !== undefined, `no row for ${name}`);
  return found;
}

/** What `pattern` captures from each line that matches it, which by default is each file row's class name. */
function rowOrder(lines: string[], pattern = /^\| \[(\w+)\.java\]/): string[] {
  return lines.flatMap((line) => line.match(pattern)?.[1] ?? []);
}

describe("parse", () => {
  it("reads a report with one mutant", () => {
    const mutations = parse(reportXml(mutationXml("SURVIVED", false)), PATH);

    assert.deepEqual(mutations, [
      {
        mutatedClass: "org.example.Banner",
        sourceFile: "Banner.java",
        status: "SURVIVED",
        detected: false,
      },
    ]);
  });

  it("reads no mutants from an empty report", () => {
    assert.deepEqual(parse(reportXml(), PATH), []);
    assert.deepEqual(parse('<mutations partial="true"/>', PATH), []);
  });

  for (const [description, xml] of [
    [
      "cut off inside a mutant",
      reportXml(mutationXml("KILLED", true)).slice(0, 120),
    ],
    [
      "cut off between mutants",
      reportXml(mutationXml("KILLED", true)).replace("</mutations>", ""),
    ],
    ["empty", ""],
    ["not XML", "oops"],
  ]) {
    it(`throws on a report that is ${description}`, () => {
      assert.throws(
        () => parse(xml, PATH),
        (error: Error) => {
          assert.ok(error.cause instanceof Error);
          assert.equal(error.message, `${PATH}: ${error.cause.message}`);
          return true;
        },
      );
    });
  }

  for (const [description, xml, root] of [
    [
      "a foreign root with children",
      "<testsuite><testcase/></testsuite>",
      "testsuite",
    ],
    ["a self-closed foreign root", "<testsuite/>", "testsuite"],
    [
      "a foreign root after an XML declaration",
      '<?xml version="1.0"?>\n<testsuite/>',
      "testsuite",
    ],
    [
      "a namespaced root",
      '<ns:mutations xmlns:ns="urn:example"/>',
      "ns:mutations",
    ],
  ]) {
    it(`throws on ${description}`, () => {
      assert.throws(() => parse(xml, PATH), {
        message: `${PATH}: Not a PITest report: the root element is <${root}>, not <mutations>.`,
      });
    });
  }

  for (const [description, xml] of [
    ["another top-level element", "<mutations/><testsuite/>"],
    ["a second <mutations>", "<mutations/><mutations/>"],
  ]) {
    it(`throws on ${description}`, () => {
      assert.throws(() => parse(xml, PATH), {
        message: `${PATH}: Not a PITest report: <mutations> must be the only top-level element.`,
      });
    });
  }

  for (const [description, search, replacement, field] of [
    [
      "no mutatedClass",
      /<mutatedClass>.*<\/mutatedClass>/,
      "",
      "<mutatedClass>",
    ],
    ["no sourceFile", /<sourceFile>.*<\/sourceFile>/, "", "<sourceFile>"],
    ["no status", "status='KILLED'", "", "status attribute"],
    ["no detected", "detected='true'", "", "detected attribute"],
    ["a whitespace-only sourceFile", "Banner.java", "  ", "<sourceFile>"],
    ["an empty status", "status='KILLED'", "status=''", "status attribute"],
    [
      "a repeated sourceFile",
      "<sourceFile>",
      "<sourceFile>Other.java</sourceFile><sourceFile>",
      "<sourceFile>",
    ],
    [
      "a mutatedClass with a child element",
      "org.example.Banner",
      "<name>org.example.Banner</name>",
      "<mutatedClass>",
    ],
  ] as const) {
    it(`throws on a mutant with ${description}`, () => {
      assert.throws(() => parse(alteredXml(search, replacement), PATH), {
        message: `${PATH}: Mutation 1 has no ${field}.`,
      });
    });
  }

  it("numbers a bad mutant by its position, counted from 1", () => {
    const xml = reportXml(mutationXml("KILLED", true), "<mutation/>");

    assert.throws(() => parse(xml, PATH), {
      message: `${PATH}: Mutation 2 has no <mutatedClass>.`,
    });
  });
});

describe("tally", () => {
  it("counts every detected status as killed", () => {
    const statuses = [
      "KILLED",
      "TIMED_OUT",
      "MEMORY_ERROR",
      "RUN_ERROR",
      "NON_VIABLE",
    ];

    const [counts] = tally(
      parse(
        reportXml(...statuses.map((status) => mutationXml(status, true))),
        PATH,
      ),
      locate,
    );

    assert.equal(counts.killed, statuses.length);
    assert.equal(counts.survived, 0);
    assert.equal(counts.noCoverage, 0);
  });

  it("counts undetected mutants as no coverage or survived", () => {
    const xml = reportXml(
      mutationXml("NO_COVERAGE", false),
      mutationXml("NO_COVERAGE", false),
      mutationXml("SURVIVED", false),
    );

    const [counts] = tally(parse(xml, PATH), locate);

    assert.equal(counts.killed, 0);
    assert.equal(counts.survived, 1);
    assert.equal(counts.noCoverage, 2);
  });

  it("attributes a nested class to its outer class's file", () => {
    const files = tally(
      [
        mutation("org.example.Banner", "Banner.java"),
        mutation("org.example.Banner$Segment", "Banner.java"),
        mutation("org.example.Banner$1", "Banner.java"),
      ],
      locate,
    );

    assert.equal(files.length, 1);
    assert.equal(files[0].source, "org/example/Banner.java");
    assert.equal(files[0].path, "app/src/main/java/org/example/Banner.java");
    assert.equal(files[0].killed, 3);
  });

  it("puts a default package class's file directly in the source root", () => {
    const files = tally(
      [mutation("Foo", "Foo.java"), mutation("Foo$Bar", "Foo.java")],
      locate,
    );

    assert.deepEqual(
      files.map(({ source, path }) => ({ source, path })),
      [{ source: "Foo.java", path: "app/src/main/java/Foo.java" }],
    );
  });

  it("keeps same-named files in different packages apart", () => {
    const files = tally(
      [
        mutation("org.example.one.Plugin", "Plugin.java"),
        mutation("org.example.two.Plugin", "Plugin.java"),
      ],
      locate,
    );

    assert.deepEqual(
      files.map((counts) => counts.path),
      [
        "app/src/main/java/org/example/one/Plugin.java",
        "app/src/main/java/org/example/two/Plugin.java",
      ],
    );
  });

  it("looks up each source file once, by its package path", () => {
    const looked: string[] = [];

    tally(
      [
        mutation("org.example.Banner", "Banner.java"),
        mutation("Foo", "Foo.java"),
        mutation("org.example.Banner$1", "Banner.java"),
        mutation("Foo$Bar", "Foo.java"),
      ],
      (source) => {
        looked.push(source);
        return locate(source);
      },
    );

    assert.deepEqual(looked, ["org/example/Banner.java", "Foo.java"]);
  });

  it("gives a source file that is not found no path", () => {
    const files = tally(
      [mutation("org.example.Banner", "Banner.java")],
      () => null,
    );

    assert.deepEqual(files, [
      {
        source: "org/example/Banner.java",
        path: null,
        killed: 1,
        survived: 0,
        noCoverage: 0,
      },
    ]);
  });
});

describe("linkTarget", () => {
  const REPO = { owner: "octo-org", repo: "widgets" };

  it("links at the pull request's head commit", () => {
    const target = linkTarget(
      "https://github.com",
      REPO,
      { head: { sha: "head123" } },
      "event456",
    );

    assert.equal(target.sha, "head123");
  });

  it("links at the event's commit without a pull request", () => {
    const target = linkTarget(
      "https://github.com",
      REPO,
      undefined,
      "event456",
    );

    assert.equal(target.sha, "event456");
  });

  it("builds the repository URL on the given server", () => {
    const target = linkTarget(
      "https://ghe.example.com",
      REPO,
      { head: { sha: "head123" } },
      "event456",
    );

    assert.equal(
      target.repositoryUrl,
      "https://ghe.example.com/octo-org/widgets",
    );
  });

  for (const [description, pullRequest] of [
    ["a pull request without a head", {}],
    ["a head without a SHA", { head: {} }],
  ] as const) {
    it(`throws on ${description}`, () => {
      assert.throws(
        () => linkTarget("https://github.com", REPO, pullRequest, "event456"),
        { message: "The pull_request event payload has no head SHA." },
      );
    });
  }
});

describe("parseThreshold", () => {
  for (const [input, threshold] of [
    ["80", 80],
    ["72.5", 72.5],
    ["0", 0],
    ["100", 100],
  ] as const) {
    it(`reads "${input}" as ${threshold}`, () => {
      assert.equal(parseThreshold(input), threshold);
    });
  }

  for (const input of ["", "abc", "-1", "101"]) {
    it(`throws on "${input}"`, () => {
      assert.throws(() => parseThreshold(input), {
        message: `The mutation-coverage-threshold input must be a percentage from 0 to 100, not "${input}".`,
      });
    });
  }
});

describe("render", () => {
  it("returns null when there are no mutants", () => {
    assert.equal(renderComment([]), null);
  });

  it("totals every file in the overall row", () => {
    const lines = renderComment([
      file("A.java", 3, 1, 2),
      file("B.java", 5, 1, 1),
    ])!.split("\n");

    assert.match(
      row(lines, "All mutated classes"),
      /\| 🔴 61\.5% \(8\/13\) \| 80\.0% \(8\/10\) \|$/,
    );
  });

  it("renders the full tables for several files", () => {
    const markdown = renderComment([
      file("Untested.java", 0, 0, 3),
      file("Beta.java", 8, 2),
      file("Low.java", 1, 1),
      file("Alpha.java", 4, 1, 1),
    ]);

    assert.equal(
      markdown,
      [
        "| Overall | Mutation coverage | Test strength |",
        "|:---|:---|:---|",
        "| All mutated classes | 🔴 61.9% (13/21) | 76.4% (13/17) |",
        "",
        "| File | Mutation coverage | Test strength |",
        "|:---|:---|:---|",
        "| [Alpha.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Alpha.java) | 🔴 66.6% (4/6) | 80.0% (4/5) |",
        "| [Beta.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Beta.java) | 🟢 80.0% (8/10) | 80.0% (8/10) |",
        "| [Low.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Low.java) | 🔴 50.0% (1/2) | 50.0% (1/2) |",
        "| [Untested.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Untested.java) | 🔴 0.0% (0/3) | n/a (0/0) |",
        "",
        LEGEND,
      ].join("\n"),
    );
  });

  it("links each file at the commit", () => {
    const lines = renderComment([file("A.java", 1, 0)])!.split("\n");

    assert.ok(
      row(lines, "[A.java]").includes(
        "(https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/A.java)",
      ),
    );
  });

  it("percent-encodes each segment of a linked path", () => {
    const lines = renderComment([
      {
        source: "org/example/A.java",
        path: "my module/#1?/(a)/b)/org/example/A.java",
        killed: 1,
        survived: 0,
        noCoverage: 0,
      },
    ])!.split("\n");

    assert.ok(
      row(lines, "[A.java]").includes(
        "(https://github.com/owner/repository/blob/abc123/my%20module/%231%3F/%28a%29/b%29/org/example/A.java)",
      ),
    );
  });

  it("passes a file at the default 80% coverage and fails one just below", () => {
    const lines = renderComment([
      file("At.java", 800, 200),
      file("Below.java", 799, 201),
    ])!.split("\n");

    assert.match(row(lines, "[At.java]"), /\| 🟢 80\.0% \(800\/1000\) \|/);
    assert.match(row(lines, "[Below.java]"), /\| 🔴 79\.9% \(799\/1000\) \|/);
  });

  it("passes a file at a 72.5% threshold and fails one just below, whatever their strength", () => {
    const markdown = renderComment(
      [file("At.java", 725, 0, 275), file("Below.java", 724, 0, 276)],
      undefined,
      undefined,
      72.5,
    )!;
    const lines = markdown.split("\n");

    assert.equal(
      row(lines, "[At.java]").replace(/^\| \S+ /, ""),
      "| 🟢 72.5% (725/1000) | 100.0% (725/725) |",
    );
    assert.equal(
      row(lines, "[Below.java]").replace(/^\| \S+ /, ""),
      "| 🔴 72.4% (724/1000) | 100.0% (724/724) |",
    );
    assert.ok(
      markdown.includes(
        "- 🟢 means a mutation coverage of 72.5% or more, and 🔴 less than 72.5%.",
      ),
    );
  });

  it("passes a file exactly at a threshold that multiplies inexactly", () => {
    // 64.4 * 250 is just above 16100 in floating point.
    const lines = renderComment(
      [file("A.java", 161, 89)],
      undefined,
      undefined,
      64.4,
    )!.split("\n");

    assert.match(row(lines, "[A.java]"), /\| 🟢 64\.4% \(161\/250\) \|/);
  });

  it("rounds a coverage just under 80% down, so it never shows as passing", () => {
    const lines = renderComment([file("A.java", 7999, 2001)])!.split("\n");

    assert.match(row(lines, "[A.java]"), /\| 🔴 79\.9% \(7999\/10000\) \|/);
  });

  it("keeps a percentage that is exact at one decimal place", () => {
    // (11 / 1000) * 1000 is exact, but (11 / 1000) * 100 * 10 falls just under 11.
    const lines = renderComment([file("A.java", 11, 989)])!.split("\n");

    assert.match(
      row(lines, "[A.java]"),
      /\| 🔴 1\.1% \(11\/1000\) \| 1\.1% \(11\/1000\) \|$/,
    );
  });

  it("leaves mutants without coverage out of test strength", () => {
    const lines = renderComment([file("A.java", 1, 0, 9)])!.split("\n");

    assert.match(
      row(lines, "[A.java]"),
      /\| 🔴 10\.0% \(1\/10\) \| 100\.0% \(1\/1\) \|$/,
    );
  });

  it("shows n/a and fails a file with no covered mutants", () => {
    const lines = renderComment([file("A.java", 0, 0, 3)])!.split("\n");

    assert.match(
      row(lines, "[A.java]"),
      /\| 🔴 0\.0% \(0\/3\) \| n\/a \(0\/0\) \|$/,
    );
  });

  it("sorts files by test strength, highest first, then by name", () => {
    const lines = renderComment([
      file("Low.java", 1, 3),
      file("Beta.java", 4, 1),
      file("High.java", 9, 0),
      file("Alpha.java", 8, 2),
    ])!.split("\n");

    assert.deepEqual(rowOrder(lines), ["High", "Alpha", "Beta", "Low"]);
  });

  it("puts files with no covered mutants last, by name", () => {
    const lines = renderComment([
      file("Zero.java", 0, 1),
      file("NoneB.java", 0, 0, 2),
      file("NoneA.java", 0, 0, 1),
    ])!.split("\n");

    assert.deepEqual(rowOrder(lines), ["Zero", "NoneA", "NoneB"]);
  });

  it("orders same-named files by their full path", () => {
    const counts = { killed: 1, survived: 0, noCoverage: 0 };

    const lines = renderComment([
      {
        source: "org/zeta/Foo.java",
        path: "app/src/main/java/org/zeta/Foo.java",
        ...counts,
      },
      {
        source: "org/alpha/Foo.java",
        path: "app/src/main/java/org/alpha/Foo.java",
        ...counts,
      },
    ])!.split("\n");

    assert.deepEqual(rowOrder(lines, /org\/(\w+)\/Foo\.java\)/), [
      "alpha",
      "zeta",
    ]);
  });

  it("shows a file without a path as its package path, unlinked", () => {
    const lines = renderComment([
      {
        source: "org/example/Banner.java",
        path: null,
        killed: 1,
        survived: 0,
        noCoverage: 0,
      },
    ])!.split("\n");

    assert.equal(
      row(lines, "Banner.java"),
      "| org/example/Banner.java | 🟢 100.0% (1/1) | 100.0% (1/1) |",
    );
  });

  it("orders tied linked and unlinked files by name, then package path, then path", () => {
    const counts = { killed: 1, survived: 0, noCoverage: 0 };
    const at = (source: string, path: string | null): FileCounts => ({
      source,
      path,
      ...counts,
    });

    const lines = renderComment([
      at("Acme/Zed.java", null),
      at("org/zeta/Beta.java", "app/src/main/java/org/zeta/Beta.java"),
      at("org/example/Beta.java", null),
      at("org/example/Beta.java", "lib/src/main/java/org/example/Beta.java"),
      at("org/example/Beta.java", "app/src/main/java/org/example/Beta.java"),
    ])!.split("\n");

    // Each file row's first cell, which has no spaces, before the circle and percentage.
    assert.deepEqual(rowOrder(lines, /^\| (\S+) \| \S+ \d/), [
      "[Beta.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Beta.java)",
      "[Beta.java](https://github.com/owner/repository/blob/abc123/lib/src/main/java/org/example/Beta.java)",
      "org/example/Beta.java",
      "[Beta.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/zeta/Beta.java)",
      "Acme/Zed.java",
    ]);
  });
});

describe("render within a length limit", () => {
  const OVERALL = [
    "| Overall | Mutation coverage | Test strength |",
    "|:---|:---|:---|",
    "| All mutated classes | 🔴 70.0% (14/20) | 82.3% (14/17) |",
  ];
  const FILE_HEADER = [
    "| File | Mutation coverage | Test strength |",
    "|:---|:---|:---|",
  ];
  const HIGH =
    "| [High.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/High.java) | 🟢 90.0% (9/10) | 90.0% (9/10) |";
  const MIDDLE =
    "| [Middle.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Middle.java) | 🟢 80.0% (4/5) | 80.0% (4/5) |";
  const LOW =
    "| [Low.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Low.java) | 🔴 50.0% (1/2) | 50.0% (1/2) |";
  const UNTESTED =
    "| [Untested.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Untested.java) | 🔴 0.0% (0/3) | n/a (0/0) |";
  const TWO_OMITTED = [
    ...OVERALL,
    "",
    "2 files with the highest test strength are not shown, to keep the report within GitHub's size limit.",
    "",
    ...FILE_HEADER,
    LOW,
    UNTESTED,
    "",
    LEGEND,
  ].join("\n");

  const FILES = [
    file("Low.java", 1, 1),
    file("Untested.java", 0, 0, 3),
    file("High.java", 9, 1),
    file("Middle.java", 4, 1),
  ];

  it("keeps every row when the full output fits exactly", () => {
    const expected = [
      ...OVERALL,
      "",
      ...FILE_HEADER,
      HIGH,
      MIDDLE,
      LOW,
      UNTESTED,
      "",
      LEGEND,
    ].join("\n");

    assert.equal(renderComment(FILES, undefined, expected.length), expected);
  });

  it("leaves rows off the top and says how many", () => {
    assert.equal(
      renderComment(FILES, undefined, TWO_OMITTED.length),
      TWO_OMITTED,
    );
  });

  it("leaves off another row when one character over", () => {
    const limit = TWO_OMITTED.length - 1;

    const markdown = renderComment(FILES, undefined, limit)!;

    assert.deepEqual(rowOrder(markdown.split("\n")), ["Untested"]);
    assert.ok(markdown.length <= limit);
  });

  it("words the line for a single omitted file", () => {
    const expected = [
      ...OVERALL,
      "",
      "One file with the highest test strength is not shown, to keep the report within GitHub's size limit.",
      "",
      ...FILE_HEADER,
      MIDDLE,
      LOW,
      UNTESTED,
      "",
      LEGEND,
    ].join("\n");

    assert.equal(renderComment(FILES, undefined, expected.length), expected);
  });

  it("keeps a file with no covered mutants longest", () => {
    const expected = [
      ...OVERALL,
      "",
      "3 files with the highest test strength are not shown, to keep the report within GitHub's size limit.",
      "",
      ...FILE_HEADER,
      UNTESTED,
      "",
      LEGEND,
    ].join("\n");

    assert.equal(renderComment(FILES, undefined, expected.length), expected);
  });

  it("leaves out the file table when no row fits", () => {
    const expected = [
      ...OVERALL,
      "",
      "4 files with the highest test strength are not shown, to keep the report within GitHub's size limit.",
      "",
      LEGEND,
    ].join("\n");

    assert.equal(renderComment(FILES, undefined, 0), expected);
  });
});

describe("render with a reference", () => {
  /** The row for `A.java`, from its first ratio cell on. */
  function comparedCells(current: FileCounts, ...reference: FileCounts[]) {
    const markdown = renderComment([current], {
      kind: "files",
      files: reference,
    })!;
    return row(markdown.split("\n"), "[A.java]").replace(/^\| \S+ /, "");
  }

  it("renders the full comparison tables", () => {
    const markdown = renderComment(
      [
        file("Untested.java", 0, 0, 3),
        file("Beta.java", 8, 2),
        file("Low.java", 1, 1),
        file("Alpha.java", 4, 1, 1),
      ],
      {
        kind: "files",
        files: [
          file("Alpha.java", 3, 2, 1),
          file("Beta.java", 9, 1),
          file("Low.java", 1, 1),
          file("Gone.java", 5, 0),
        ],
      },
    );

    assert.equal(
      markdown,
      [
        "| Overall | Mutation coverage | Change | Test strength | Change |",
        "|:---|---:|:---|---:|:---|",
        "| All mutated classes | 72.2% → 🔴 61.9% (13/21) | ⬇️ -10.3 | 76.4% → 76.4% (13/17) | ➖ 0.0 |",
        "",
        "| File | Mutation coverage | Change | Test strength | Change |",
        "|:---|---:|:---|---:|:---|",
        "| [Alpha.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Alpha.java) | 50.0% → 🔴 66.6% (4/6) | ⬆️ +16.7 | 60.0% → 80.0% (4/5) | ⬆️ +20.0 |",
        "| [Beta.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Beta.java) | 90.0% → 🟢 80.0% (8/10) | ⬇️ -10.0 | 90.0% → 80.0% (8/10) | ⬇️ -10.0 |",
        "| [Low.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Low.java) | 50.0% → 🔴 50.0% (1/2) | ➖ 0.0 | 50.0% → 50.0% (1/2) | ➖ 0.0 |",
        "| [Untested.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Untested.java) | 🔴 0.0% (0/3) | new | n/a (0/0) | new |",
        "",
        COMPARISON_LEGEND,
      ].join("\n"),
    );
  });

  it("calls the results this run's in the legend when the subject is a run", () => {
    const markdown = render(
      "https://github.com/owner/repository",
      "abc123",
      [file("A.java", 9, 1)],
      { kind: "files", files: [file("A.java", 8, 2)] },
      { threshold: 80, maxLength: Infinity, subject: "run" },
    )!;

    const legend = COMPARISON_LEGEND.replaceAll(
      "this pull request's",
      "this run's",
    );
    assert.ok(markdown.endsWith(`\n\n${legend}`), markdown);
  });

  it("marks a rise with an up arrow and a plus sign", () => {
    assert.match(
      comparedCells(file("A.java", 9, 1), file("A.java", 8, 2)),
      /\| ⬆️ \+10\.0 \|$/,
    );
  });

  it("marks a fall with a down arrow and a hyphen", () => {
    assert.match(
      comparedCells(file("A.java", 484, 516), file("A.java", 516, 484)),
      /\| ⬇️ -3\.2 \|$/,
    );
  });

  for (const [description, current, reference] of [
    ["no change", file("A.java", 1, 1), file("A.java", 2, 2)],
    ["a tiny rise", file("A.java", 10000, 0), file("A.java", 9999, 1)],
    ["a tiny fall", file("A.java", 9999, 1), file("A.java", 10000, 0)],
  ] as const) {
    it(`shows ${description} as a change of 0.0`, () => {
      assert.match(comparedCells(current, reference), /\| ➖ 0\.0 \|$/);
    });
  }

  it("rounds the change from the exact ratios, not the shown percentages", () => {
    // 66.6% less 0.0% would be 66.6.
    assert.match(
      comparedCells(file("A.java", 2, 1), file("A.java", 0, 1)),
      /\| 0\.0% → 66\.6% \(2\/3\) \| ⬆️ \+66\.7 \|$/,
    );
  });

  it("puts the circle before this pull request's coverage only, for a file in the reference", () => {
    assert.equal(
      comparedCells(file("A.java", 9, 1), file("A.java", 8, 2)),
      "| 80.0% → 🟢 90.0% (9/10) | ⬆️ +10.0 | 80.0% → 90.0% (9/10) | ⬆️ +10.0 |",
    );
    assert.equal(
      comparedCells(file("A.java", 7, 3), file("A.java", 8, 2)),
      "| 80.0% → 🔴 70.0% (7/10) | ⬇️ -10.0 | 80.0% → 70.0% (7/10) | ⬇️ -10.0 |",
    );
  });

  it("shows only the current value, with its circle, and new, for a file not in the reference", () => {
    assert.equal(
      comparedCells(file("A.java", 9, 1), file("B.java", 1, 0)),
      "| 🟢 90.0% (9/10) | new | 90.0% (9/10) | new |",
    );
  });

  for (const [description, current, reference, cells] of [
    [
      "current",
      file("A.java", 0, 0, 1),
      file("A.java", 1, 0),
      "| 100.0% → 🔴 0.0% (0/1) | ⬇️ -100.0 | 100.0% → n/a (0/0) | n/a |",
    ],
    [
      "reference",
      file("A.java", 1, 0),
      file("A.java", 0, 0, 1),
      "| 0.0% → 🟢 100.0% (1/1) | ⬆️ +100.0 | n/a → 100.0% (1/1) | n/a |",
    ],
  ] as const) {
    it(`shows a change of n/a when the ${description} side has no ratio`, () => {
      assert.equal(comparedCells(current, reference), cells);
    });
  }

  it("shows a merged row with differing paths as its package path, unlinked", () => {
    const inLib = (counts: FileCounts): FileCounts => ({
      ...counts,
      path: "lib/src/main/java/org/example/A.java",
    });

    const markdown = renderComment(
      [file("A.java", 3, 1), inLib(file("A.java", 5, 0, 1))],
      {
        kind: "files",
        files: [file("A.java", 1, 1), inLib(file("A.java", 2, 0))],
      },
    )!;

    assert.equal(
      row(markdown.split("\n"), "org/example/A.java"),
      "| org/example/A.java | 75.0% → 🟢 80.0% (8/10) | ⬆️ +5.0 | 75.0% → 88.8% (8/9) | ⬆️ +13.9 |",
    );
  });

  it("shows an overall change of n/a when no file is in the reference", () => {
    const markdown = renderComment([file("A.java", 9, 1)], {
      kind: "files",
      files: [file("B.java", 1, 0)],
    })!;

    assert.equal(
      row(markdown.split("\n"), "All mutated classes"),
      "| All mutated classes | n/a → 🟢 90.0% (9/10) | n/a | n/a → 90.0% (9/10) | n/a |",
    );
  });

  it("leaves rows off a comparison table to fit exactly", () => {
    const expected = [
      "| Overall | Mutation coverage | Change | Test strength | Change |",
      "|:---|---:|:---|---:|:---|",
      "| All mutated classes | 76.4% → 🔴 70.0% (14/20) | ⬇️ -6.5 | 76.4% → 82.3% (14/17) | ⬆️ +5.9 |",
      "",
      "2 files with the highest test strength are not shown, to keep the report within GitHub's size limit.",
      "",
      "| File | Mutation coverage | Change | Test strength | Change |",
      "|:---|---:|:---|---:|:---|",
      "| [Low.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Low.java) | 50.0% → 🔴 50.0% (1/2) | ➖ 0.0 | 50.0% → 50.0% (1/2) | ➖ 0.0 |",
      "| [Untested.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Untested.java) | 🔴 0.0% (0/3) | new | n/a (0/0) | new |",
      "",
      COMPARISON_LEGEND,
    ].join("\n");

    const markdown = renderComment(
      [
        file("Low.java", 1, 1),
        file("Untested.java", 0, 0, 3),
        file("High.java", 9, 1),
        file("Middle.java", 4, 1),
      ],
      {
        kind: "files",
        files: [
          file("High.java", 8, 2),
          file("Middle.java", 4, 1),
          file("Low.java", 1, 1),
        ],
      },
      expected.length,
    );

    assert.equal(markdown, expected);
  });

  const EMPTY: Reference = { kind: "empty", pattern: "base/**/mutations.xml" };
  const NOTE =
    "No mutants were found in the reference reports matching `base/**/mutations.xml`, so there is no comparison.";

  it("words the note about a reference without mutants", () => {
    assert.equal(emptyReferenceNote("base/**/mutations.xml"), NOTE);
  });

  it("renders the plain tables and legend, with a note, for an empty reference", () => {
    assert.equal(
      renderComment([file("A.java", 1, 0)], EMPTY),
      [
        "| Overall | Mutation coverage | Test strength |",
        "|:---|:---|:---|",
        "| All mutated classes | 🟢 100.0% (1/1) | 100.0% (1/1) |",
        "",
        NOTE,
        "",
        "| File | Mutation coverage | Test strength |",
        "|:---|:---|:---|",
        "| [A.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/A.java) | 🟢 100.0% (1/1) | 100.0% (1/1) |",
        "",
        LEGEND,
      ].join("\n"),
    );
  });

  const TWO_FILES = [file("High.java", 1, 0), file("Low.java", 0, 1)];
  const NOTED_OVERALL = [
    "| Overall | Mutation coverage | Test strength |",
    "|:---|:---|:---|",
    "| All mutated classes | 🔴 50.0% (1/2) | 50.0% (1/2) |",
    "",
    NOTE,
    "",
  ];

  it("counts the note toward the length limit, above the omitted line", () => {
    const expected = [
      ...NOTED_OVERALL,
      "One file with the highest test strength is not shown, to keep the report within GitHub's size limit.",
      "",
      "| File | Mutation coverage | Test strength |",
      "|:---|:---|:---|",
      "| [Low.java](https://github.com/owner/repository/blob/abc123/app/src/main/java/org/example/Low.java) | 🔴 0.0% (0/1) | 0.0% (0/1) |",
      "",
      LEGEND,
    ].join("\n");

    assert.equal(renderComment(TWO_FILES, EMPTY, expected.length), expected);
    assert.ok(
      !renderComment(TWO_FILES, EMPTY, expected.length - 1)!.includes(
        "[Low.java]",
      ),
    );
  });

  it("keeps the note when no row fits", () => {
    const expected = [
      ...NOTED_OVERALL,
      "2 files with the highest test strength are not shown, to keep the report within GitHub's size limit.",
      "",
      LEGEND,
    ].join("\n");

    assert.equal(renderComment(TWO_FILES, EMPTY, 0), expected);
  });
});
