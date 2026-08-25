import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MotionProvider } from "../components/motion-provider";
import { ApplicationServicesProvider } from "../lib/application-services";
import { overwriteGetLocale } from "../paraglide/runtime.js";
import { createTestApplicationServices } from "../test/application-services";
import { TestQueryProvider } from "../test/query";
import { SignInPage } from "./sign-in-page";

const testServices = createTestApplicationServices();
const signInEmailMock = testServices.authentication.signInEmail;
const getAccessSessionMock = testServices.api.getAccessSession;

describe("SignInPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    overwriteGetLocale(() => "en");
    signInEmailMock.mockResolvedValue({ data: { token: "session-token" }, error: null });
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
  });

  it("returns email verification to the localized frontend page", async () => {
    render(
      <ApplicationServicesProvider services={testServices.services}>
        <TestQueryProvider>
          <MemoryRouter>
            <MotionProvider reducedMotion="never">
              <SignInPage />
            </MotionProvider>
          </MemoryRouter>
        </TestQueryProvider>
      </ApplicationServicesProvider>,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), {
      target: { value: "member@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "a-secure-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() =>
      expect(signInEmailMock).toHaveBeenCalledWith({
        email: "member@example.com",
        password: "a-secure-password",
        rememberMe: true,
        callbackURL: `${window.location.origin}/en/verify-email`,
      }),
    );
    await waitFor(() => expect(getAccessSessionMock).toHaveBeenCalledWith(expect.any(AbortSignal)));
  });
});
