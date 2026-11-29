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
import * as core from "@actions/core";
import { context, getOctokit } from "@actions/github";

import { overlapMessage, overlappingReports, readReports } from "./gather.ts";
import { commentClient, upsertComment } from "./github.ts";
import { bodyLimit, summaryText } from "./output.ts";
import {
  emptyReferenceNote,
  linkTarget,
  parse,
  parseThreshold,
  render,
  tally,
  type Reference,
} from "./report.ts";
import { listTrackedFiles, sourceLocator } from "./sources.ts";

async function run(): Promise<void> {
  const pullRequest = context.eventName === "pull_request";
  const pattern = core.getInput("reports", { required: true });
  const referencePattern = core.getInput("reference-reports");
  const header = core.getInput("header", { required: true });
  const token = core.getInput("github-token", { required: true });
  const threshold = parseThreshold(
    core.getInput("mutation-coverage-threshold"),
  );

  const root = process.env.GITHUB_WORKSPACE ?? process.cwd();
  const reports = await readReports(pattern, root);
  const referenceReports =
    referencePattern === "" ? [] : await readReports(referencePattern, root);
  const overlap = overlappingReports(reports, referenceReports, root);
  if (overlap.length > 0) {
    throw new Error(overlapMessage(overlap));
  }
  let tracked: string[] = [];
  if (reports.length > 0) {
    try {
      tracked = await listTrackedFiles(root);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      core.warning(
        `Could not list the repository's files with git, so no file is linked: ${message}`,
      );
    }
  }
  const locateFrom = sourceLocator(root, tracked);
  const files = reports.flatMap((report) =>
    tally(parse(report.xml, report.path), locateFrom(report.path)),
  );
  const unfound = files.filter((file) => file.path === null).length;
  if (unfound > 0) {
    core.info(
      `${unfound} source file(s) were not found in the repository, so their rows have no link.`,
    );
  }
  let read = `${reports.length} report(s)`;
  let reference: Reference = { kind: "none" };
  if (referencePattern !== "") {
    read += ` and ${referenceReports.length} reference report(s)`;
    // Reference files are never linked.
    const referenceFiles = referenceReports.flatMap((report) =>
      tally(parse(report.xml, report.path), () => null),
    );
    if (referenceFiles.length === 0) {
      core.warning(emptyReferenceNote(referencePattern));
      reference = { kind: "empty", pattern: referencePattern };
    } else {
      reference = { kind: "files", files: referenceFiles };
    }
  }
  const { repositoryUrl, sha } = linkTarget(
    context.serverUrl,
    context.repo,
    context.payload.pull_request,
    context.sha,
  );
  const body = render(repositoryUrl, sha, files, reference, {
    threshold,
    maxLength: bodyLimit(header),
    subject: pullRequest ? "pull request" : "run",
  });

  // The summary goes first, so a fork pull request whose comment fails still shows its results.
  let results = `Read ${read}`;
  try {
    await core.summary.addRaw(summaryText(header, body, pattern)).write();
    results += "; job summary written";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    core.notice(`The job summary was not written: ${message}`);
    results += "; job summary not written";
  }
  if (pullRequest) {
    const outcome = await upsertComment(
      commentClient(getOctokit(token), context.issue),
      header,
      body,
    );
    results += `; comment ${outcome}`;
  }
  core.info(`${results}.`);
}

try {
  await run();
} catch (error) {
  core.setFailed(error instanceof Error ? error.message : String(error));
}
