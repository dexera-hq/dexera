import { pathToFileURL } from "node:url";

import { z } from "zod";

export const pullRequestTitlePattern =
  /^(?:build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(?:\([a-z0-9][a-z0-9._/-]*\))?!?: [^\s](?:.*[^\s])?$/u;

export function validatePullRequestTitle(title) {
  const parsedTitle = z.string().safeParse(title);
  if (!parsedTitle.success || !pullRequestTitlePattern.test(parsedTitle.data)) {
    throw new Error(
      "Pull request title must use Conventional Commit syntax, for example: feat(web): add export controls",
    );
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    validatePullRequestTitle(process.env.PR_TITLE);
    console.log("Pull request title follows Conventional Commit syntax.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Pull request title validation failed");
    process.exitCode = 1;
  }
}
