// Reads production's use of the billing cycle against Dexera's budgets (ADR 0022,
// docs/engineering/deployment.md, "Plan and budgets"), read-only: the plan and spend limits,
// Workers requests and CPU, D1 rows and storage per database, R2 operations, the ledgers, each
// scheduled job's CPU a run over the last day, and the last day's error lines. The budgets come
// from contracts/reads.json, exported by apps/api/src/plan.rs, so none is restated here.
//
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... pnpm usage
//
// It prints aggregates only, and exits 1 when anything reaches the warning share of its budget,
// Workers Paid is missing or the Workers spend limit is off.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_DIRECTORY, apiDatabase, CRONS, ROOT, workerConfig } from "./cloudflare.mjs";

const API = "https://api.cloudflare.com/client/v4";
const READS = JSON.parse(readFileSync(resolve(ROOT, "contracts/reads.json"), "utf8"));
const DAY_MS = 86_400_000;

/** R2's Class A operations (writes and lists); deletes and aborts are free; the rest is Class B. */
const R2_CLASS_A = new Set([
  "ListBuckets",
  "PutBucket",
  "ListObjects",
  "PutObject",
  "CopyObject",
  "CompleteMultipartUpload",
  "CreateMultipartUpload",
  "ListMultipartUploads",
  "UploadPart",
  "UploadPartCopy",
  "ListParts",
  "PutBucketEncryption",
  "PutBucketCors",
  "PutBucketLifecycleConfiguration",
]);
const R2_FREE = new Set(["DeleteObject", "DeleteObjects", "DeleteBucket", "AbortMultipartUpload"]);

/** `class A`, `class B` or `free`, for an R2 action as GraphQL Analytics names it. */
export function r2Class(action) {
  if (R2_FREE.has(action)) return "free";
  return R2_CLASS_A.has(action) ? "class A" : "class B";
}

/** The billing cycle `now` falls in: its first day (UTC midnight), its next, and its days. */
export function cycleOf(now, startDay = READS.cycle_start_day) {
  const date = new Date(now);
  const month = date.getUTCMonth() - (date.getUTCDate() < startDay ? 1 : 0);
  const start = new Date(Date.UTC(date.getUTCFullYear(), month, startDay));
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, startDay));
  return { start, next, days: Math.round((next - start) / DAY_MS) };
}

/** The `p` quantile (0 to 1) of `values`, linearly interpolated; undefined when empty. */
export function quantile(values, p) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * p;
  const low = Math.floor(at);
  const high = Math.min(low + 1, sorted.length - 1);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

/** A row of the budget table: `used` against `budget`, flagged at the warning share. */
export function measure(name, used, budget, warning = READS.budgets.warning_percent) {
  const share = budget > 0 ? (used / budget) * 100 : 0;
  return { name, used, budget, share, warn: share >= warning };
}

/** Each scheduled job's CPU a run in ms, from the scheduled invocations, by job name. */
export function jobs(runs, crons = CRONS) {
  const names = Object.fromEntries(Object.entries(crons).map(([name, cron]) => [cron, name]));
  const by = new Map();
  for (const run of runs) {
    const name = names[run.cron] ?? `unknown (${run.cron})`;
    const job = by.get(name) ?? { name, cpu: [], failed: 0 };
    job.cpu.push(run.cpuTimeUs / 1000);
    if (run.status !== "success") job.failed += 1;
    by.set(name, job);
  }
  return [...by.values()]
    .map(({ name, cpu, failed }) => ({
      name,
      runs: cpu.length,
      p50: quantile(cpu, 0.5),
      p99: quantile(cpu, 0.99),
      max: Math.max(...cpu),
      failed,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function call(token, path, { method = "GET", body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok || answer?.success === false || answer?.errors?.length) {
    const why = answer?.errors?.map((error) => error.message).join("; ") || response.status;
    throw new Error(
      `Cloudflare refused ${path.split("?")[0].split("/").slice(-2).join("/")}: ${why}`,
    );
  }
  return answer.result ?? answer.data;
}

const graphql = (token, account, query) =>
  call(token, "/graphql", { method: "POST", body: { query, variables: { account } } }).then(
    (data) => data.viewer.accounts[0],
  );

const day = (date) => date.toISOString().slice(0, 10);

async function read(token, account, now) {
  const cycle = cycleOf(now);
  const since = new Date(now - DAY_MS).toISOString();
  const usage = await graphql(
    token,
    account,
    `query($account: String!) { viewer { accounts(filter: { accountTag: $account }) {
      workers: workersInvocationsAdaptive(limit: 100, filter: { date_geq: "${day(cycle.start)}", date_leq: "${day(new Date(now))}" }) {
        dimensions { scriptName } sum { requests cpuTimeUs } }
      failures: workersInvocationsAdaptive(limit: 100, filter: { datetime_geq: "${since}", status_neq: "success" }) {
        dimensions { scriptName status } sum { requests } }
      d1: d1AnalyticsAdaptiveGroups(limit: 100, filter: { date_geq: "${day(cycle.start)}", date_leq: "${day(new Date(now))}" }) {
        dimensions { databaseId } sum { rowsRead rowsWritten } }
      r2: r2OperationsAdaptiveGroups(limit: 100, filter: { date_geq: "${day(cycle.start)}", date_leq: "${day(new Date(now))}" }) {
        dimensions { actionType } sum { requests } }
      runs: workersInvocationsScheduled(limit: 10000, filter: { datetime_geq: "${since}" }) {
        cron cpuTimeUs status }
    } } }`,
  );
  const [subscriptions, policies, databases] = await Promise.all([
    call(token, `/accounts/${account}/subscriptions`),
    call(token, `/accounts/${account}/billing/spend-policies`),
    call(token, `/accounts/${account}/d1/database`),
  ]);
  const config = workerConfig(API_DIRECTORY);
  const accountName = apiDatabase(config).database_name;
  const accountDatabase = databases.find((database) => database.name === accountName);
  const ledgers = accountDatabase
    ? await call(token, `/accounts/${account}/d1/database/${accountDatabase.uuid}/query`, {
        method: "POST",
        body: {
          sql: "SELECT database, SUM(rows) AS rows, SUM(CASE WHEN day = ?2 THEN rows ELSE 0 END) AS today FROM write_budget WHERE day >= ?1 GROUP BY database",
          params: [day(cycle.start), day(new Date(now))],
        },
      }).then((results) => results[0].results)
    : [];
  const logs = await call(token, `/accounts/${account}/workers/observability/telemetry/query`, {
    method: "POST",
    body: {
      queryId: "usage",
      timeframe: { from: now - DAY_MS, to: now },
      view: "calculations",
      parameters: {
        calculations: [{ operator: "count" }],
        groupBys: [
          { type: "string", value: "$metadata.level" },
          { type: "string", value: "fields.message" },
        ],
        filters: [{ key: "$metadata.level", operation: "neq", type: "string", value: "INFO" }],
      },
      limit: 50,
    },
  }).then((result) => result.calculations?.[0]?.aggregates ?? []);
  return {
    cycle,
    usage,
    subscriptions,
    policies,
    databases,
    ledgers,
    logs,
    daily: dailyLedgers(config.vars),
  };
}

/** The day's budget of each ledger whose day is a setting (`AI_DAILY_CALLS`), from `vars`. */
export function dailyLedgers(vars = {}) {
  return Object.fromEntries(
    Object.entries(READS.budgets.daily_ledgers).map(([name, { setting, default: fallback }]) => {
      const value = Number.parseInt(vars[setting] ?? "", 10);
      return [name, Number.isInteger(value) && value > 0 ? value : fallback];
    }),
  );
}

/** Everything the report says, from what `read` returned: pure, so the harness can test it. */
export function report(
  { cycle, usage, subscriptions, policies, databases, ledgers, logs, daily = dailyLedgers() },
  now,
) {
  const { resources, ledgers: ledgerBudgets } = READS.budgets;
  const sum = (rows, field) => rows.reduce((total, row) => total + (row.sum[field] ?? 0), 0);
  const names = Object.fromEntries(databases.map((database) => [database.uuid, database.name]));
  const elapsed = Math.max((now - cycle.start) / DAY_MS, 1 / 24);
  const r2 = { "class A": 0, "class B": 0, free: 0 };
  for (const row of usage.r2) r2[r2Class(row.dimensions.actionType)] += row.sum.requests;
  const budgets = [
    measure("Workers requests", sum(usage.workers, "requests"), resources.requests.cycle_budget),
    measure(
      "Workers CPU ms",
      Math.round(sum(usage.workers, "cpuTimeUs") / 1000),
      resources.cpu_ms.cycle_budget,
    ),
    measure("D1 rows read", sum(usage.d1, "rowsRead"), resources.rows_read.cycle_budget),
    measure("D1 rows written", sum(usage.d1, "rowsWritten"), resources.rows_written.cycle_budget),
    measure(
      "D1 storage bytes",
      databases.reduce((total, database) => total + (database.file_size ?? 0), 0),
      resources.d1_bytes.cycle_budget,
    ),
    measure("R2 Class A", r2["class A"], resources.r2_writes.cycle_budget),
    measure("R2 Class B", r2["class B"], resources.r2_reads.cycle_budget),
  ];
  const perDatabase = usage.d1.map((row) => ({
    name: names[row.dimensions.databaseId] ?? "another database",
    read: row.sum.rowsRead,
    written: row.sum.rowsWritten,
  }));
  const ledgerRows = Object.entries(ledgerBudgets).map(([name, budget]) => {
    const row = ledgers.find((ledger) => ledger.database === name);
    const cycleRow = measure(name, row?.rows ?? 0, budget);
    const dayBudget = daily[name] ?? Math.floor(budget / cycle.days);
    return { ...cycleRow, today: measure(name, row?.today ?? 0, dayBudget) };
  });
  const paid = subscriptions.some(
    (subscription) =>
      subscription.rate_plan?.id === "workers_paid" && subscription.state === "Paid",
  );
  const limit = policies.find(
    (policy) =>
      policy.product_id === "workers" && policy.action === "usage_block" && policy.enabled,
  );
  const failures = usage.failures.map((row) => ({
    worker: row.dimensions.scriptName,
    status: row.dimensions.status,
    count: row.sum.requests,
  }));
  const lines = logs.map((row) => ({
    level: row.groups[0]?.value,
    message: row.groups[1]?.value ?? "(no event name)",
    count: row.count,
  }));
  const alarms = [
    ...budgets
      .filter((row) => row.warn)
      .map((row) => `${row.name} at ${row.share.toFixed(1)}% of the cycle`),
    ...ledgerRows
      .filter((row) => row.warn)
      .map((row) => `ledger ${row.name} at ${row.share.toFixed(1)}% of the cycle`),
    ...ledgerRows
      .filter((row) => row.today.warn)
      .map((row) => `ledger ${row.name} at ${row.today.share.toFixed(1)}% of today`),
    ...(paid ? [] : ["Workers Paid is not active"]),
    ...(limit ? [] : ["no enabled Workers spend limit"]),
  ];
  return {
    cycle,
    elapsedDays: elapsed,
    paid,
    limit: limit && { cents: limit.threshold_cents, email: Boolean(limit.notification_email) },
    budgets,
    perDatabase,
    ledgers: ledgerRows,
    jobs: jobs(usage.runs),
    failures,
    lines,
    alarms,
  };
}

const number = (value) =>
  value === undefined
    ? "-"
    : Number.isInteger(value)
      ? value.toLocaleString("en")
      : value.toFixed(1);

function table(header, rows) {
  const cells = [header, ...rows].map((row) => row.map(String));
  const widths = header.map((_, column) => Math.max(...cells.map((row) => row[column].length)));
  return cells
    .map((row) =>
      row
        .map((cell, column) =>
          column ? cell.padStart(widths[column]) : cell.padEnd(widths[column]),
        )
        .join("  "),
    )
    .join("\n");
}

function print(result) {
  const { cycle } = result;
  console.log(
    `Cycle ${day(cycle.start)} to ${day(cycle.next)} (${cycle.days} days), day ${result.elapsedDays.toFixed(1)}.`,
  );
  console.log(
    `Workers Paid: ${result.paid ? "active" : "NOT ACTIVE"}. Workers spend limit: ${
      result.limit
        ? `$${(result.limit.cents / 100).toFixed(2)}, ${result.limit.email ? "with" : "without"} an email`
        : "NONE"
    }.\n`,
  );
  console.log(
    table(
      ["Budget", "Used", "Cycle budget", "Share"],
      result.budgets.map((row) => [
        row.name,
        number(row.used),
        number(row.budget),
        `${row.share.toFixed(2)}%${row.warn ? " !" : ""}`,
      ]),
    ),
  );
  console.log(
    `\n${table(
      ["D1 database", "Rows read", "Rows written"],
      result.perDatabase.map((row) => [row.name, number(row.read), number(row.written)]),
    )}`,
  );
  console.log(
    `\n${table(
      ["Ledger", "Cycle", "Share", "Today", "Of today's"],
      result.ledgers.map((row) => [
        row.name,
        number(row.used),
        `${row.share.toFixed(2)}%`,
        number(row.today.used),
        `${row.today.share.toFixed(2)}%${row.today.warn ? " !" : ""}`,
      ]),
    )}`,
  );
  console.log(
    `\nScheduled jobs, last 24 hours, CPU ms a run:\n${table(
      ["Job", "Runs", "P50", "P99", "Max", "Failed"],
      result.jobs.map((job) => [
        job.name,
        number(job.runs),
        number(job.p50),
        number(job.p99),
        number(job.max),
        number(job.failed),
      ]),
    )}`,
  );
  console.log(
    `\nInvocations that did not succeed, last 24 hours: ${
      result.failures.length
        ? result.failures.map((row) => `${row.worker} ${row.status} ${row.count}`).join(", ")
        : "none"
    }.`,
  );
  console.log(
    `Warning and error lines, last 24 hours (Workers Logs, sampled): ${
      result.lines.length
        ? result.lines.map((row) => `${row.message} (${row.level}) ${row.count}`).join(", ")
        : "none"
    }.`,
  );
  console.log(
    result.alarms.length
      ? `\nAct on: ${result.alarms.join(", ")}.`
      : "\nEverything is within its budget.",
  );
}

async function main() {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) {
    throw new Error(
      "Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID; see docs/engineering/deployment.md.",
    );
  }
  const now = Date.now();
  const result = report(await read(token, account, now), now);
  print(result);
  if (result.alarms.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
