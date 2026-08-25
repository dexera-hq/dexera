import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { MotionProvider } from "@/components/motion-provider";
import { ApplicationServicesProvider } from "@/lib/application-services";
import { overwriteGetLocale } from "@/paraglide/runtime.js";
import { createTestApplicationServices } from "@/test/application-services";
import { TestQueryProvider } from "@/test/query";

import { WaitlistPage } from "./waitlist-page";

const testServices = createTestApplicationServices();

describe("WaitlistPage server rendering", () => {
  it("keeps reveal content visible in server-rendered markup", () => {
    overwriteGetLocale(() => "en");

    const markup = renderToString(
      <ApplicationServicesProvider services={testServices.services}>
        <TestQueryProvider>
          <StaticRouter location="/en" basename="/en">
            <MotionProvider>
              <WaitlistPage />
            </MotionProvider>
          </StaticRouter>
        </TestQueryProvider>
      </ApplicationServicesProvider>,
    );

    expect(markup).toContain("Know what moves");
    expect(markup).toContain("JOIN WAITLIST");
    expect(markup).not.toContain("opacity:0");
  });
});
