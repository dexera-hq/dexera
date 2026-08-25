import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestApplicationServices } from "@/test/application-services";
import { createTestQueryClient } from "@/test/query";

import { AccessProvider, useAccess } from "./access-context";
import { accessSessionQueryOptions } from "./access-queries";
import { ApplicationServicesProvider } from "./application-services";

const testServices = createTestApplicationServices();
const getAccessConfigMock = testServices.api.getAccessConfig;
const getAccessSessionMock = testServices.api.getAccessSession;

function AccessProbe() {
  const access = useAccess();
  return (
    <output>
      {access.loading ? "loading" : "ready"}:{access.user?.email ?? "anonymous"}:
      {String(access.waitlistEnabled)}
    </output>
  );
}

describe("AccessProvider", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reuses a session fetched before React mounts", async () => {
    const queryClient = createTestQueryClient();
    getAccessConfigMock.mockResolvedValue({ waitlistEnabled: false });
    getAccessSessionMock.mockResolvedValue({
      session: {
        user: {
          id: "member-1",
          name: "Member",
          email: "member@example.com",
          role: "member",
          accessStatus: "active",
          locale: "en",
        },
      },
    });
    await queryClient.fetchQuery(accessSessionQueryOptions(testServices.api));

    render(
      <ApplicationServicesProvider services={testServices.services}>
        <QueryClientProvider client={queryClient}>
          <AccessProvider>
            <AccessProbe />
          </AccessProvider>
        </QueryClientProvider>
      </ApplicationServicesProvider>,
    );

    await waitFor(() => expect(screen.getByText("ready:member@example.com:false")).toBeVisible());
    expect(getAccessSessionMock).toHaveBeenCalledOnce();
    expect(getAccessConfigMock).toHaveBeenCalledOnce();
  });
});
