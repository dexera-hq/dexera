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

  it("shows Google callback errors on the originating page", async () => {
    renderApp("/sign-in?error=access_denied");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google authentication was canceled.",
    );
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
    expect(screen.getByText("Enter a valid email address.")).toHaveAttribute("role", "alert");
  });

  it("renders the waitlist and validation in French", async () => {
    overwriteGetLocale(() => "fr");
    renderApp("/");

    expect(
      await screen.findByRole("heading", { name: /Anticipez les mouvements/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "REJOINDRE LA LISTE" }));
    expect(screen.getByText("Saisissez une adresse e-mail valide.")).toHaveAttribute(
      "role",
      "alert",
    );
  });
});
