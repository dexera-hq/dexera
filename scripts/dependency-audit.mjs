import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { z } from "zod";

const exceptionFile = new URL("../.github/dependency-audit-exceptions.json", import.meta.url);
const maximumExceptionDays = 30;
const severityRanks = new Map([
  ["info", 0],
  ["low", 1],
  ["moderate", 2],
  ["high", 3],
  ["critical", 4],
]);
const recordSchema = z.record(z.string(), z.unknown());
const nonemptyStringSchema = z.string().trim().min(1);

function isObject(value) {
  return recordSchema.safeParse(value).success;
}

function calendarDay(value, field) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new Error(`${field} must use YYYY-MM-DD`);
  }
  const milliseconds = Date.parse(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString().slice(0, 10) !== value
  ) {
    throw new Error(`${field} must be a real calendar date`);
  }
  return milliseconds / 86_400_000;
}

function validateException(exception, todayDay) {
  if (!isObject(exception)) throw new Error("Every audit exception must be an object");
  const fields = ["ghsaId", "package", "owner", "rationale", "approvedOn", "expiresOn"];
  if (
    Object.keys(exception).length !== fields.length ||
    !fields.every((field) => nonemptyStringSchema.safeParse(exception[field]).success)
  ) {
    throw new Error(
      `Audit exceptions require exactly these non-empty fields: ${fields.join(", ")}`,
    );
  }
  if (
    !/^GHSA-[23456789cfghjmpqrvwx]{4}-[23456789cfghjmpqrvwx]{4}-[23456789cfghjmpqrvwx]{4}$/u.test(
      exception.ghsaId,
    )
  ) {
    throw new Error(`Invalid GitHub advisory identifier: ${exception.ghsaId}`);
  }
  const approvedDay = calendarDay(exception.approvedOn, `${exception.ghsaId} approvedOn`);
  const expiresDay = calendarDay(exception.expiresOn, `${exception.ghsaId} expiresOn`);
  if (approvedDay > todayDay) throw new Error(`${exception.ghsaId} has a future approval date`);
  if (expiresDay < approvedDay) throw new Error(`${exception.ghsaId} expires before approval`);
  if (expiresDay - approvedDay > maximumExceptionDays) {
    throw new Error(`${exception.ghsaId} exceeds the ${maximumExceptionDays}-day exception limit`);
  }
  if (expiresDay < todayDay)
    throw new Error(`${exception.ghsaId} expired on ${exception.expiresOn}`);
  return `${exception.ghsaId}\u0000${exception.package}`;
}

export function parseAuditCommandResult(result) {
  if (result.error) throw new Error(`Unable to run pnpm audit: ${result.error.message}`);
  if (result.signal) throw new Error(`pnpm audit terminated with signal ${result.signal}`);
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`pnpm audit failed with exit code ${result.status}: ${result.stderr.trim()}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error("pnpm audit returned malformed JSON");
  }
}

export function evaluateAuditReport(report, exceptions, today = new Date()) {
  if (
    !isObject(report) ||
    !isObject(report.advisories) ||
    !isObject(report.metadata) ||
    !isObject(report.metadata.vulnerabilities) ||
    !["info", "low", "moderate", "high", "critical"].every(
      (severity) =>
        Number.isInteger(report.metadata.vulnerabilities[severity]) &&
        report.metadata.vulnerabilities[severity] >= 0,
    )
  ) {
    throw new Error("pnpm audit response is missing advisories or metadata");
  }
  if (!Array.isArray(exceptions)) throw new Error("Audit exception manifest must be an array");

  const todayDay = calendarDay(today.toISOString().slice(0, 10), "current date");
  const exceptionByAdvisory = new Map();
  for (const exception of exceptions) {
    const key = validateException(exception, todayDay);
    if (exceptionByAdvisory.has(key))
      throw new Error(`Duplicate audit exception: ${exception.ghsaId}`);
    exceptionByAdvisory.set(key, exception);
  }

  const blocking = [];
  const excepted = [];
  const usedExceptions = new Set();
  for (const advisory of Object.values(report.advisories)) {
    if (
      !isObject(advisory) ||
      !nonemptyStringSchema.safeParse(advisory.module_name).success ||
      !z.string().safeParse(advisory.severity).success ||
      !z.string().safeParse(advisory.github_advisory_id).success ||
      !/^GHSA-[23456789cfghjmpqrvwx]{4}-[23456789cfghjmpqrvwx]{4}-[23456789cfghjmpqrvwx]{4}$/u.test(
        advisory.github_advisory_id,
      ) ||
      !severityRanks.has(advisory.severity)
    ) {
      throw new Error("pnpm audit returned a malformed advisory");
    }
    if (severityRanks.get(advisory.severity) < severityRanks.get("high")) continue;

    const key = `${advisory.github_advisory_id}\u0000${advisory.module_name}`;
    if (exceptionByAdvisory.has(key)) {
      usedExceptions.add(key);
      excepted.push(advisory);
    } else {
      blocking.push(advisory);
    }
  }

  const unused = [...exceptionByAdvisory.entries()]
    .filter(([key]) => !usedExceptions.has(key))
    .map(([, exception]) => exception);
  if (unused.length) {
    throw new Error(
      `Remove unused audit exceptions: ${unused.map((exception) => exception.ghsaId).join(", ")}`,
    );
  }
  if (blocking.length) {
    throw new Error(
      `High or critical dependency advisories: ${blocking
        .map(
          (advisory) =>
            `${advisory.github_advisory_id} (${advisory.module_name}, ${advisory.severity})`,
        )
        .join(", ")}`,
    );
  }

  return {
    advisories: Object.keys(report.advisories).length,
    excepted: excepted.length,
  };
}

export async function runDependencyAudit() {
  const [exceptionsText, commandResult] = await Promise.all([
    readFile(exceptionFile, "utf8"),
    Promise.resolve(
      spawnSync("pnpm", ["audit", "--json"], {
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
      }),
    ),
  ]);
  const exceptions = JSON.parse(exceptionsText);
  const report = parseAuditCommandResult(commandResult);
  const result = evaluateAuditReport(report, exceptions);
  console.log(
    `Dependency audit passed (${result.advisories} total advisories, ${result.excepted} excepted).`,
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runDependencyAudit().catch((error) => {
    console.error(error instanceof Error ? error.message : "Dependency audit failed");
    process.exitCode = 1;
  });
}
