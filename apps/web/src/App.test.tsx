import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { overwriteGetLocale } from "./paraglide/runtime.js";

const useAccessMock = vi.hoisted(() => vi.fn());
const useReducedMotionMock = vi.hoisted(() => vi.fn(() => false));
const signInSocialMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/access-context", () => ({ useAccess: useAccessMock }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: useReducedMotionMock,
}));
vi.mock("@/components/turnstile", () => ({
  Turnstile: () => <div data-testid="turnstile" />,
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { email: vi.fn(), social: signInSocialMock },
    signUp: { email: vi.fn() },
  },
}));

function renderRoute(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe("App", () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useReducedMotionMock.mockReturnValue(false);
    signInSocialMock.mockResolvedValue({
      data: { url: "https://accounts.google.com" },
      error: null,
    });
    overwriteGetLocale(() => "en");
    useAccessMock.mockReturnValue({
      loading: false,
      waitlistEnabled: true,
      user: null,
      refresh: vi.fn(),
    });
  });

  it("renders the waitlist with its resilient video background", () => {
    const { container } = renderRoute("/");

    expect(screen.getByRole("heading", { name: /Know what moves/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /member sign in/i })).toHaveAttribute(
      "href",
      "/sign-in",
    );
    const videos = container.querySelectorAll("video");
    expect(videos).toHaveLength(2);
    expect(videos[0]).toHaveAttribute("autoplay");
    expect(videos[0]).not.toHaveAttribute("loop");
    expect(videos[0]).toHaveAttribute("playsinline");
    expect(videos[0]).toHaveAttribute("poster", "/media/dexera-market-floor.png");
    expect(videos[0]).not.toHaveAttribute("controls");
    expect(videos[1]).not.toHaveAttribute("autoplay");
    fireEvent.error(videos[1]!);
    expect(container.querySelector("video")).toBeNull();
    expect(
      container.querySelector('img[src="/media/dexera-market-floor.png"]'),
    ).toBeInTheDocument();
  });

  it("plays the waitlist background forward and then in reverse", () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const { container } = renderRoute("/");
    const videos = container.querySelectorAll("video");
    const forward = videos[0]!;
    const reverse = videos[1]!;

    fireEvent.canPlay(forward);
    fireEvent.canPlay(reverse);
    fireEvent.ended(forward);

    expect(reverse).toHaveClass("opacity-100");
    expect(forward).toHaveClass("opacity-0");
    expect(play).toHaveBeenLastCalledWith();

    fireEvent.ended(reverse);

    expect(forward).toHaveClass("opacity-100");
    expect(reverse).toHaveClass("opacity-0");
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("suppresses background video for reduced-motion visitors", () => {
    useReducedMotionMock.mockReturnValue(true);
    const { container } = renderRoute("/");

    expect(container.querySelector("video")).toBeNull();
    expect(
      container.querySelector('img[src="/media/dexera-market-floor.png"]'),
    ).toBeInTheDocument();
  });

  it("starts Google sign-in without allowing implicit registration", async () => {
    renderRoute("/sign-in");

    const googleButton = screen.getByRole("button", { name: /Continue with Google/i });
    expect(googleButton).toBeEnabled();
    fireEvent.click(googleButton);

    await waitFor(() =>
      expect(signInSocialMock).toHaveBeenCalledWith({
        provider: "google",
        callbackURL: `${window.location.origin}/en/`,
        errorCallbackURL: `${window.location.origin}/en/sign-in`,
      }),
    );
  });

  it("shows Google callback errors on the originating page", () => {
    renderRoute("/sign-in?error=access_denied");

    expect(screen.getByRole("alert")).toHaveTextContent("Google authentication was canceled.");
  });

  it("shows invitation failures returned from Google registration", () => {
    renderRoute("/register?error=REGISTRATION_REQUIRES_INVITATION");

    expect(screen.getByRole("alert")).toHaveTextContent("Registration requires an invitation.");
  });

  it("shows form errors inline on their invalid inputs", () => {
    renderRoute("/sign-in");

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    const email = screen.getByRole("textbox", { name: "Email address" });
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email.closest("[data-state]")).toHaveAttribute("data-state", "error");
    expect(screen.getByText("Enter a valid email address.")).toHaveAttribute("role", "alert");
  });

  it("renders the waitlist and validation in French", () => {
    overwriteGetLocale(() => "fr");
    renderRoute("/");

    expect(screen.getByRole("heading", { name: /Anticipez les mouvements/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "REJOINDRE LA LISTE" }));
    expect(screen.getByText("Saisissez une adresse e-mail valide.")).toHaveAttribute(
      "role",
      "alert",
    );
  });

  it("redirects active members from the access gate into the app", async () => {
    useAccessMock.mockReturnValue({
      loading: false,
      waitlistEnabled: true,
      user: {
        id: "user-1",
        name: "Member",
        email: "member@example.com",
        role: "member",
        accessStatus: "active",
      },
      refresh: vi.fn(),
    });
    renderRoute("/");

    expect(await screen.findByText("AUTHORIZED WORKSPACE")).toBeInTheDocument();
    expect(screen.getByText(/Welcome, Member/i)).toBeInTheDocument();
  });
});
