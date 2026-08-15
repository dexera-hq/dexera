import { act, renderHook, waitFor } from "@testing-library/react";
import type { FormEvent } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRegistration } from "./use-registration";

const { apiFetchMock, navigateMock, refreshMock, signInMock, signUpMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  navigateMock: vi.fn(),
  refreshMock: vi.fn(),
  signInMock: vi.fn(),
  signUpMock: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => navigateMock,
  useSearchParams: () => [new URLSearchParams("invite=valid-invitation")],
}));
vi.mock("@/lib/access-context", () => ({ useAccess: () => ({ refresh: refreshMock }) }));
vi.mock("@/lib/api", () => ({ apiFetch: apiFetchMock }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: { email: signInMock }, signUp: { email: signUpMock } },
}));

describe("useRegistration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiFetchMock.mockResolvedValue({
      valid: true,
      email: "invited@example.com",
      role: "tester",
    });
    signUpMock.mockResolvedValue({ data: { token: null }, error: null });
    signInMock.mockResolvedValue({ data: { token: "session-token" }, error: null });
    refreshMock.mockResolvedValue(undefined);
  });

  it("signs an invited user in before entering the workspace", async () => {
    const { result } = renderHook(() => useRegistration());
    await waitFor(() => expect(result.current.invitation?.valid).toBe(true));

    act(() => {
      result.current.setName("Invited User");
      result.current.setPassword("a-secure-password");
      result.current.setTerms(true);
      result.current.completeTurnstile("turnstile-token");
    });
    await act(async () => {
      await result.current.submit({ preventDefault: vi.fn() } as unknown as FormEvent);
    });

    expect(signUpMock).toHaveBeenCalledWith(
      expect.objectContaining({ email: "invited@example.com" }),
      expect.objectContaining({
        headers: expect.objectContaining({ "x-dexera-invite": "valid-invitation" }),
      }),
    );
    expect(signInMock).toHaveBeenCalledWith({
      email: "invited@example.com",
      password: "a-secure-password",
    });
    expect(refreshMock).toHaveBeenCalledOnce();
    expect(navigateMock).toHaveBeenCalledWith("/", { replace: true });
  });
});
