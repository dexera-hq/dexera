import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { overwriteGetLocale } from "../paraglide/runtime.js";
import { TestQueryProvider } from "../test/query";
import { SignInPage } from "./sign-in-page";

const signInEmailMock = vi.hoisted(() => vi.fn());
const getAccessSessionMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", () => ({ applicationApi: { getAccessSession: getAccessSessionMock } }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: { social: vi.fn() } },
  authClientWithoutRedirect: { signIn: { email: signInEmailMock } },
}));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => false,
}));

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
      <TestQueryProvider>
        <MemoryRouter>
          <SignInPage />
        </MemoryRouter>
      </TestQueryProvider>,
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
