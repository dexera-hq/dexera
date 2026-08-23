import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestQueryClient } from "@/test/query";

import { AccessProvider, useAccess } from "./access-context";
import { accessSessionQueryOptions } from "./access-queries";

const { getAccessConfigMock, getAccessSessionMock } = vi.hoisted(() => ({
  getAccessConfigMock: vi.fn(),
  getAccessSessionMock: vi.fn(),
}));

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  applicationApi: {
    getAccessConfig: getAccessConfigMock,
    getAccessSession: getAccessSessionMock,
  },
}));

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
    await queryClient.fetchQuery(accessSessionQueryOptions());

    render(
      <QueryClientProvider client={queryClient}>
        <AccessProvider>
          <AccessProbe />
        </AccessProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText("ready:member@example.com:false")).toBeVisible());
    expect(getAccessSessionMock).toHaveBeenCalledOnce();
    expect(getAccessConfigMock).toHaveBeenCalledOnce();
  });
});
