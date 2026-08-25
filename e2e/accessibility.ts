import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { expect } from "./fixtures";

type AccessibilityException = {
  route: string;
  ruleId: string;
  target: string;
  reason: string;
  owner: string;
  removeWhen: string;
};

const exceptions: AccessibilityException[] = [];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);

function targetSelector(target: unknown[]) {
  return target.map(String).join(" > ");
}

export async function expectNoBlockingAccessibilityViolations(page: Page, route: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("*").evaluateAll((elements) => {
    for (const element of elements) {
      if (!(element instanceof HTMLElement)) continue;
      element.style.setProperty("animation-delay", "0s", "important");
      element.style.setProperty("animation-duration", "0s", "important");
      element.style.setProperty("scroll-behavior", "auto", "important");
      element.style.setProperty("transition-delay", "0s", "important");
      element.style.setProperty("transition-duration", "0s", "important");
    }
  });
  const result = await new AxeBuilder({ page }).analyze();
  const matches = new Set();
  const unexpected = [];
  for (const violation of result.violations.filter(({ impact }) =>
    BLOCKING_IMPACTS.has(impact ?? ""),
  )) {
    for (const node of violation.nodes) {
      const target = targetSelector(node.target);
      const exception = exceptions.find(
        (candidate) =>
          candidate.route === route &&
          candidate.ruleId === violation.id &&
          candidate.target === target,
      );
      if (exception) matches.add(exception);
      else unexpected.push({ ruleId: violation.id, impact: violation.impact, target });
    }
  }
  const stale = exceptions
    .filter((exception) => exception.route === route && !matches.has(exception))
    .map(({ ruleId, target }) => ({ ruleId, target }));
  expect(stale, `Stale accessibility exceptions for ${route}`).toEqual([]);
  expect(unexpected, `Serious or critical accessibility violations for ${route}`).toEqual([]);
}
