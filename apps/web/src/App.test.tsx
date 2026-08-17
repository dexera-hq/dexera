import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";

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

function prepareMedia(video: HTMLVideoElement, duration: number) {
  Object.defineProperty(video, "duration", { configurable: true, value: duration });
  Object.defineProperty(video, "readyState", {
    configurable: true,
    value: HTMLMediaElement.HAVE_METADATA,
  });
  fireEvent.loadedMetadata(video);
}

function scrollPageTo(progress: number) {
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    value: 3000,
  });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
  Object.defineProperty(window, "scrollY", { configurable: true, value: 2000 * progress });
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
    useAccessMock.mockReturnValue({
      loading: false,
      waitlistEnabled: true,
      user: null,
      refresh: vi.fn(),
    });
  });

  it("renders the waitlist background as a paused, scroll-owned video", () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const { container } = renderRoute("/");

    expect(screen.getByRole("heading", { name: /Know what moves/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /member sign in/i })).toHaveAttribute(
      "href",
      "/sign-in",
    );

    const videos = container.querySelectorAll("video");
    expect(videos).toHaveLength(1);
    const video = videos[0]!;
    expect(video).toHaveAttribute("playsinline");
    expect(video).not.toHaveAttribute("controls");
    expect(video).not.toHaveAttribute("autoplay");
    expect(video).not.toHaveAttribute("loop");
    expect(video.muted).toBe(true);
    expect(container.querySelector("video source")).toHaveAttribute(
      "src",
      "/media/dexera-seedance.mp4",
    );
    // The scroll owns the playhead; playing would fight it for the same property.
    expect(play).not.toHaveBeenCalled();
  });

  it("eases the playhead toward the page progress instead of jumping to it", () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const { container } = renderRoute("/");
    const video = container.querySelector("video")!;
    prepareMedia(video, 12);
    scrollPageTo(0.5);

    fireEvent.scroll(window);
    expect(frames).toHaveLength(1);

    // The first frame only times the clock: there is no earlier frame timestamp to measure
    // against, and inventing one would move the playhead by a guessed amount.
    frames.shift()!(1_000);
    expect(video.currentTime).toBe(0);

    // The next 16 ms frame covers roughly 1 - e^(-0.128) of the six-second distance, so the
    // playhead moves toward the target without arriving at it.
    frames.shift()!(1_016);
    expect(video.currentTime).toBeGreaterThan(0);
    expect(video.currentTime).toBeLessThan(6);

    // Running the queue out converges on the target rather than oscillating around it.
    for (let tick = 2; tick <= 200 && frames.length > 0; tick += 1) {
      frames.shift()!(1_000 + tick * 16);
    }
    expect(video.currentTime).toBeCloseTo(6, 2);
  });

  it("contains overscroll while the scrub track is mounted and restores it after", () => {
    const { unmount } = renderRoute("/");
    expect(document.documentElement.style.overscrollBehaviorY).toBe("none");

    unmount();
    expect(document.documentElement.style.overscrollBehaviorY).toBe("");
  });

  it("holds the first frame for reduced-motion visitors", () => {
    useReducedMotionMock.mockReturnValue(true);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const frame = vi.spyOn(window, "requestAnimationFrame");
    const { container } = renderRoute("/");
    const video = container.querySelector("video")!;
    prepareMedia(video, 12);
    scrollPageTo(0.9);

    fireEvent.scroll(window);

    expect(video.currentTime).toBe(0);
    expect(frame).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  it("starts Google sign-in without allowing implicit registration", async () => {
    renderRoute("/sign-in");

    const googleButton = screen.getByRole("button", { name: /Continue with Google/i });
    expect(googleButton).toBeEnabled();
    fireEvent.click(googleButton);

    await waitFor(() =>
      expect(signInSocialMock).toHaveBeenCalledWith({
        provider: "google",
        callbackURL: `${window.location.origin}/`,
        errorCallbackURL: `${window.location.origin}/sign-in`,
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
