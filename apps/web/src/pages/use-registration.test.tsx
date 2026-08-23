import { act, renderHook, waitFor } from "@testing-library/react";
import type { FormEvent } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestQueryProvider } from "@/test/query";

import { useRegistration } from "./use-registration";

const {
  getAccessSessionMock,
  inspectInvitationMock,
  navigateMock,
  signInMock,
  signInSocialMock,
  signUpMock,
} = vi.hoisted(() => ({
  getAccessSessionMock: vi.fn(),
  inspectInvitationMock: vi.fn(),
  navigateMock: vi.fn(),
  signInMock: vi.fn(),
  signInSocialMock: vi.fn(),
  signUpMock: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => navigateMock,
  useSearchParams: () => [new URLSearchParams("invite=valid-invitation")],
}));
vi.mock("@/lib/api", () => ({
  applicationApi: {
    getAccessSession: getAccessSessionMock,
    inspectInvitation: inspectInvitationMock,
  },
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { social: signInSocialMock },
    signUp: { email: signUpMock },
  },
  authClientWithoutRedirect: { signIn: { email: signInMock } },
}));

describe("useRegistration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    inspectInvitationMock.mockResolvedValue({
      valid: true,
      email: "invited@example.com",
      role: "member",
      locale: "en",
      expiresAt: "2026-08-30T12:00:00.000Z",
    });
    getAccessSessionMock.mockResolvedValue({ session: null });
    signUpMock.mockResolvedValue({ data: { token: null }, error: null });
    signInMock.mockResolvedValue({ data: { token: "session-token" }, error: null });
    signInSocialMock.mockResolvedValue({
      data: { url: "https://accounts.google.com" },
      error: null,
    });
  });

  it("signs an invited user in before entering the workspace", async () => {
    const { result } = renderHook(() => useRegistration(), { wrapper: TestQueryProvider });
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
        headers: expect.objectContaining({ "x-dexera-invite-token": "valid-invitation" }),
      }),
    );
    expect(signInMock).toHaveBeenCalledWith({
      email: "invited@example.com",
      password: "a-secure-password",
      callbackURL: `${window.location.origin}/en/verify-email`,
    });
    expect(getAccessSessionMock).toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledWith("/", { replace: true });
  });

  it("requires terms and forwards the invitation for Google registration", async () => {
    const { result } = renderHook(() => useRegistration(), { wrapper: TestQueryProvider });
    await waitFor(() => expect(result.current.invitation?.valid).toBe(true));

    await act(async () => {
      await result.current.startGoogleRegistration();
    });
    expect(signInSocialMock).not.toHaveBeenCalled();
    expect(result.current.errors.terms).toBe("Accept the terms to create your account.");

    act(() => result.current.setTerms(true));
    await act(async () => {
      await result.current.startGoogleRegistration();
    });

    expect(signInSocialMock).toHaveBeenCalledWith({
      provider: "google",
      requestSignUp: true,
      callbackURL: `${window.location.origin}/en/`,
      errorCallbackURL: `${window.location.origin}/en/register?invite=valid-invitation`,
      additionalData: { invitationToken: "valid-invitation", locale: "en" },
    });
  });
});
