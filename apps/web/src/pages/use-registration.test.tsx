import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApplicationServicesProvider } from "@/lib/application-services";
import { createTestApplicationServices } from "@/test/application-services";
import { TestQueryProvider } from "@/test/query";

import { useRegistration } from "./use-registration";

const testServices = createTestApplicationServices();
const getAccessSessionMock = testServices.api.getAccessSession;
const inspectInvitationMock = testServices.api.inspectInvitation;
const signInMock = testServices.authentication.signInEmail;
const signInSocialMock = testServices.authentication.signInSocial;
const signUpMock = testServices.authentication.signUpEmail;
let currentPath = "";

function LocationObserver() {
  const location = useLocation();
  useEffect(() => {
    currentPath = location.pathname;
  }, [location.pathname]);
  return null;
}

function RegistrationTestProvider({ children }: { children: ReactNode }) {
  return (
    <ApplicationServicesProvider services={testServices.services}>
      <TestQueryProvider>
        <MemoryRouter initialEntries={["/register?invite=valid-invitation"]}>
          <LocationObserver />
          {children}
        </MemoryRouter>
      </TestQueryProvider>
    </ApplicationServicesProvider>
  );
}

describe("useRegistration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentPath = "/register";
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
    const { result } = renderHook(() => useRegistration(), { wrapper: RegistrationTestProvider });
    await waitFor(() => expect(result.current.invitation?.valid).toBe(true));

    act(() => {
      result.current.setName("Invited User");
      result.current.setPassword("a-secure-password");
      result.current.setTerms(true);
      result.current.completeTurnstile("turnstile-token");
    });
    await act(async () => {
      await result.current.submit();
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
    expect(currentPath).toBe("/");
  });

  it("requires terms and forwards the invitation for Google registration", async () => {
    const { result } = renderHook(() => useRegistration(), { wrapper: RegistrationTestProvider });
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
