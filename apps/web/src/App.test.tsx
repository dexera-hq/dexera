import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";

const useAccessMock = vi.hoisted(() => vi.fn());
const useReducedMotionMock = vi.hoisted(() => vi.fn(() => false));

vi.mock("@/lib/access-context", () => ({ useAccess: useAccessMock }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: useReducedMotionMock,
}));
vi.mock("@/components/turnstile", () => ({
  Turnstile: () => <div data-testid="turnstile" />,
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

  it("keeps Google authentication visibly unavailable", () => {
    renderRoute("/sign-in");

    expect(screen.getByText(/Google sign-in coming soon/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Google sign-in coming soon/i })).toBeDisabled();
  });

  it("shows form errors inline on their invalid inputs", () => {
    renderRoute("/sign-in");

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    const email = screen.getByRole("textbox", { name: "Email address" });
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email.closest("[data-state]")).toHaveAttribute("data-state", "error");
    expect(screen.getByText("Enter a valid email address.")).toHaveAttribute("role", "alert");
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
