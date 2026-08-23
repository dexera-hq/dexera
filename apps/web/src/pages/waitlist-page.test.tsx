import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { MotionProvider } from "@/components/motion-provider";
import { overwriteGetLocale } from "@/paraglide/runtime.js";
import { TestQueryProvider } from "@/test/query";

import { WaitlistPage } from "./waitlist-page";

vi.mock("@/components/turnstile", () => ({ Turnstile: () => <div className="turnstile" /> }));

describe("WaitlistPage server rendering", () => {
  it("keeps reveal content visible in server-rendered markup", () => {
    overwriteGetLocale(() => "en");

    const markup = renderToString(
      <TestQueryProvider>
        <StaticRouter location="/en" basename="/en">
          <MotionProvider>
            <WaitlistPage />
          </MotionProvider>
        </StaticRouter>
      </TestQueryProvider>,
    );

    expect(markup).toContain("Know what moves");
    expect(markup).toContain("JOIN WAITLIST");
    expect(markup).not.toContain("opacity:0");
  });
});
