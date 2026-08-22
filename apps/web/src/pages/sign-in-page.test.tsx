import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { overwriteGetLocale } from "../paraglide/runtime.js";
import { SignInPage } from "./sign-in-page";

const refreshMock = vi.hoisted(() => vi.fn());
const signInEmailMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/access-context", () => ({ useAccess: () => ({ refresh: refreshMock }) }));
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
    refreshMock.mockResolvedValue(undefined);
  });

  it("returns email verification to the localized frontend page", async () => {
    render(
      <MemoryRouter>
        <SignInPage />
      </MemoryRouter>,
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
  });
});
