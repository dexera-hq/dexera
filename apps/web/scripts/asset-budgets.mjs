import { z } from "zod";

const budgetConfigurationSchema = z.object({
  budgets: z.record(z.string(), z.record(z.string(), z.number())),
});

export function recommendedBudget(metric) {
  const roundKiB = (value) => Math.ceil((value * 1.05) / 1024) * 1024;
  return Object.fromEntries(
    Object.entries(metric)
      .filter(([name]) => name.endsWith("Bytes"))
      .map(([name, value]) => [name, roundKiB(value)]),
  );
}

export function enforceBudgets(report, configuration) {
  const parsedConfiguration = budgetConfigurationSchema.safeParse(configuration);
  if (!parsedConfiguration.success) {
    throw new Error("Asset budget configuration is malformed");
  }
  const { budgets } = parsedConfiguration.data;
  const failures = [];
  const metricNames = Object.keys(report.metrics);
  if (JSON.stringify(Object.keys(budgets).sort()) !== JSON.stringify(metricNames.sort())) {
    throw new Error("Asset budget keys must exactly match reported metrics");
  }
  for (const name of metricNames.sort()) {
    const actual = report.metrics[name];
    const budget = budgets[name];
    if (
      !budget ||
      JSON.stringify(Object.keys(budget).sort()) !== JSON.stringify(Object.keys(actual).sort())
    ) {
      throw new Error(`Asset budget shape is malformed: ${name}`);
    }
    for (const [measurement, value] of Object.entries(actual)) {
      const maximum = budget[measurement];
      if (!Number.isSafeInteger(maximum) || maximum <= 0) {
        throw new Error(`Asset budget must be a positive integer: ${name}.${measurement}`);
      }
      if (value > maximum) failures.push(`${name}.${measurement}: ${value} > ${maximum}`);
    }
  }
  if (failures.length > 0) {
    const recommendations = Object.fromEntries(
      metricNames.sort().map((name) => [name, recommendedBudget(report.metrics[name])]),
    );
    throw new Error(
      `Asset budgets exceeded:\n${failures.join("\n")}\nReviewed 5% ceilings:\n${JSON.stringify(recommendations, null, 2)}`,
    );
  }
}
