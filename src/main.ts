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

import { bodyLimit, upsert } from "./comment.ts";
import { readReports } from "./gather.ts";
import { commentClient } from "./github.ts";
import { linkTarget, parse, render, tally } from "./report.ts";

async function run(): Promise<void> {
  if (context.eventName !== "pull_request") {
    core.setFailed("mutation-report runs only on pull_request events.");
    return;
  }
  const pattern = core.getInput("reports", { required: true });
  const header = core.getInput("header", { required: true });
  const token = core.getInput("github-token", { required: true });

  const reports = await readReports(
    pattern,
    process.env.GITHUB_WORKSPACE ?? process.cwd(),
  );
  const files = reports.flatMap((report) =>
    tally(report.module, parse(report.xml, report.path)),
  );
  const { repositoryUrl, sha } = linkTarget(
    context.serverUrl,
    context.repo,
    context.payload.pull_request,
  );
  const body = render(repositoryUrl, sha, files, bodyLimit(header));

  const outcome = await upsert(
    commentClient(getOctokit(token), context.issue),
    header,
    body,
  );
  core.info(`Read ${reports.length} report(s); comment ${outcome}.`);
}

try {
  await run();
} catch (error) {
  core.setFailed(error instanceof Error ? error.message : String(error));
}
