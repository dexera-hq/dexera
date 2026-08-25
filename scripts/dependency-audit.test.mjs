import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { evaluateAuditReport, parseAuditCommandResult } from "./dependency-audit.mjs";

const today = new Date("2026-08-25T12:00:00.000Z");

function report(advisories = []) {
  return {
    advisories: Object.fromEntries(advisories.map((advisory, index) => [index, advisory])),
    metadata: {
      vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 },
    },
  };
}

function advisory(severity = "high") {
  return {
    github_advisory_id: "GHSA-2345-6789-cfgh",
    module_name: "example-package",
    severity,
  };
}

function exception(overrides = {}) {
  return {
    ghsaId: "GHSA-2345-6789-cfgh",
    package: "example-package",
    owner: "@dexera-hq/security",
    rationale: "No safe upstream release is available.",
    approvedOn: "2026-08-01",
    expiresOn: "2026-08-30",
    ...overrides,
  };
}

describe("dependency audit policy", () => {
  it("allows advisories below high severity", () => {
    assert.deepEqual(evaluateAuditReport(report([advisory("moderate")]), [], today), {
      advisories: 1,
      excepted: 0,
    });
  });

  it("blocks high and critical advisories without matching exceptions", () => {
    assert.throws(
      () => evaluateAuditReport(report([advisory("high"), advisory("critical")]), [], today),
      /High or critical dependency advisories/u,
    );
  });

  it("allows an exact, active, time-limited exception", () => {
    assert.deepEqual(evaluateAuditReport(report([advisory()]), [exception()], today), {
      advisories: 1,
      excepted: 1,
    });
  });

  it("rejects expired, overlong, duplicate, mismatched, and unused exceptions", () => {
    assert.throws(
      () =>
        evaluateAuditReport(report([advisory()]), [exception({ expiresOn: "2026-08-24" })], today),
      /expired/u,
    );
    assert.throws(
      () =>
        evaluateAuditReport(report([advisory()]), [exception({ approvedOn: "2026-07-01" })], today),
      /30-day/u,
    );
    assert.throws(
      () => evaluateAuditReport(report([advisory()]), [exception(), exception()], today),
      /Duplicate/u,
    );
    assert.throws(
      () =>
        evaluateAuditReport(
          report([advisory()]),
          [exception({ package: "different-package" })],
          today,
        ),
      /unused/u,
    );
    assert.throws(() => evaluateAuditReport(report(), [exception()], today), /unused/u);
  });

  it("fails closed on malformed audit output and command failures", () => {
    assert.throws(() => evaluateAuditReport({}, [], today), /missing advisories/u);
    assert.throws(
      () => parseAuditCommandResult({ status: 2, signal: null, stderr: "registry unavailable" }),
      /registry unavailable/u,
    );
    assert.throws(
      () => parseAuditCommandResult({ status: 0, signal: null, stdout: "not json", stderr: "" }),
      /malformed JSON/u,
    );
  });
});
