import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { overwriteGetLocale } from "./paraglide/runtime.js";
import { appMocks, renderApp, setupAppTest } from "./test/app-harness";

describe("public application routes", () => {
  beforeEach(setupAppTest);

  it("shows a stable fallback while a route module loads", () => {
    renderApp("/");

    expect(screen.getByText("DEXERA")).toBeInTheDocument();
  });

  it("renders the waitlist route for an anonymous visitor", async () => {
    renderApp("/");

    expect(await screen.findByRole("heading", { name: /Know what moves/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /member sign in/i })).toHaveAttribute(
      "href",
      "/en/sign-in",
    );
  });

  it("contains overscroll while the scrub track is mounted and restores it after", async () => {
    const { unmount } = renderApp("/");
    await waitFor(() => expect(document.documentElement.style.overscrollBehaviorY).toBe("none"));

    unmount();
    expect(document.documentElement.style.overscrollBehaviorY).toBe("");
  });

  it("starts Google sign-in without allowing implicit registration", async () => {
    renderApp("/sign-in");

    const googleButton = await screen.findByRole("button", { name: /Continue with Google/i });
    expect(googleButton).toBeEnabled();
    fireEvent.click(googleButton);

    await waitFor(() =>
      expect(appMocks.signInSocial).toHaveBeenCalledWith({
        provider: "google",
        callbackURL: `${window.location.origin}/en/`,
        errorCallbackURL: `${window.location.origin}/en/sign-in`,
      }),
    );
  });

  it("explains the terms requirement before Google registration", async () => {
    renderApp("/register");

    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Accept the terms to create your account.",
    );
    expect(appMocks.signInSocial).not.toHaveBeenCalled();
  });

  it("shows Google callback errors on the originating page", async () => {
    renderApp("/sign-in?error=access_denied");

    expect(
      (await screen.findByText("Google authentication was canceled.")).closest('[role="alert"]'),
    ).toBeVisible();
  });

  it("shows invitation failures returned from Google registration", async () => {
    renderApp("/register?error=REGISTRATION_REQUIRES_INVITATION");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Registration requires an invitation.",
    );
  });

  it("shows form errors inline on their invalid inputs", async () => {
    renderApp("/sign-in");

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));

    const email = screen.getByRole("textbox", { name: "Email address" });
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAttribute("aria-describedby", "sign-in-email-error");
    expect(document.getElementById("sign-in-email-error")).toHaveTextContent(
      "Enter a valid email address.",
    );
  });

  it("validates and submits a password recovery request", async () => {
    renderApp("/forgot-password");

    const email = await screen.findByRole("textbox", { name: "Email address" });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(appMocks.requestPasswordReset).not.toHaveBeenCalled();

    fireEvent.change(email, { target: { value: "member@example.com" } });
    expect(email).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await waitFor(() =>
      expect(appMocks.requestPasswordReset).toHaveBeenCalledWith({
        email: "member@example.com",
        redirectTo: `${window.location.origin}/en/reset-password`,
      }),
    );
    expect(
      (
        await screen.findByText("If that account exists, a reset link will arrive shortly.", {
          selector: ".sr-only",
        })
      ).closest('[role="status"]'),
    ).toBeVisible();
  });

  it("rejects invalid and tokenless password resets", async () => {
    renderApp("/reset-password");

    const password = await screen.findByLabelText("New password");
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    expect(password).toHaveAttribute("aria-invalid", "true");
    expect(
      screen
        .getByText("This reset link is invalid.", { selector: ".sr-only" })
        .closest('[role="alert"]'),
    ).toBeVisible();

    fireEvent.change(password, { target: { value: "valid-password" } });
    expect(password).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    expect(appMocks.resetPassword).not.toHaveBeenCalled();
    expect(
      screen
        .getByText("This reset link is invalid.", { selector: ".sr-only" })
        .closest('[role="alert"]'),
    ).toBeVisible();
  });

  it("submits a valid password reset token and supports password visibility", async () => {
    renderApp("/reset-password?token=reset-token");

    const password = await screen.findByLabelText("New password");
    const visibility = screen.getByRole("button", { name: "Show password" });
    fireEvent.click(visibility);
    expect(password).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide password" })).toBeVisible();

    fireEvent.change(password, { target: { value: "valid-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() =>
      expect(appMocks.resetPassword).toHaveBeenCalledWith({
        newPassword: "valid-password",
        token: "reset-token",
      }),
    );
    expect(await screen.findByRole("button", { name: "Password updated" })).toBeVisible();
  });

  it("shows reset errors returned by authentication", async () => {
    appMocks.resetPassword.mockResolvedValueOnce({
      data: null,
      error: { code: "INVALID_PASSWORD", message: "Invalid password", status: 400 },
    });
    renderApp("/reset-password?token=expired-token");

    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "valid-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The email or password is incorrect.",
    );
  });

  it("renders the waitlist and validation in French", async () => {
    overwriteGetLocale(() => "fr");
    renderApp("/");

    expect(
      await screen.findByRole("heading", { name: /Anticipez les mouvements/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "REJOINDRE LA LISTE" }));
    expect(document.getElementById("waitlist-email-error")).toHaveTextContent(
      "Saisissez une adresse e-mail valide.",
    );
  });
});
