import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { overwriteGetLocale } from "./paraglide/runtime.js";
import { TestQueryProvider } from "./test/query";

const useAccessMock = vi.hoisted(() => vi.fn());
const useReducedMotionMock = vi.hoisted(() => vi.fn(() => false));
const signInSocialMock = vi.hoisted(() => vi.fn());
const getAdminWaitlistMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/access-context", () => ({ useAccess: useAccessMock }));
vi.mock("@/lib/api", () => ({ applicationApi: { getAdminWaitlist: getAdminWaitlistMock } }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: useReducedMotionMock,
}));
vi.mock("@/components/turnstile", () => ({
  Turnstile: () => <div data-testid="turnstile" />,
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { social: signInSocialMock },
    signUp: { email: vi.fn() },
  },
  authClientWithoutRedirect: { signIn: { email: vi.fn() } },
}));

function renderRoute(path: string) {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </TestQueryProvider>,
  );
}

function mockViewportWidth(wide: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: wide && query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function mockActiveUser(role: "member" | "admin" = "member") {
  useAccessMock.mockReturnValue({
    loading: false,
    waitlistEnabled: true,
    user: {
      id: `${role}-1`,
      name: role,
      email: `${role}@example.com`,
      role,
      accessStatus: "active",
      locale: "en",
    },
    refresh: vi.fn(),
  });
}

describe("App", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useReducedMotionMock.mockReturnValue(false);
    mockViewportWidth(true);
    signInSocialMock.mockResolvedValue({
      data: { url: "https://accounts.google.com" },
      error: null,
    });
    getAdminWaitlistMock.mockResolvedValue({ items: [], counts: {}, nextCursor: null });
    overwriteGetLocale(() => "en");
    useAccessMock.mockReturnValue({
      loading: false,
      waitlistEnabled: true,
      user: null,
      refresh: vi.fn(),
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  });

  it("shows a stable fallback while a route module loads", () => {
    renderRoute("/");

    expect(screen.getByText("DEXERA")).toBeInTheDocument();
  });

  it("renders the waitlist route for an anonymous visitor", async () => {
    renderRoute("/");

    expect(await screen.findByRole("heading", { name: /Know what moves/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /member sign in/i })).toHaveAttribute(
      "href",
      "/en/sign-in",
    );
  });

  it("contains overscroll while the scrub track is mounted and restores it after", async () => {
    const { unmount } = renderRoute("/");
    await waitFor(() => expect(document.documentElement.style.overscrollBehaviorY).toBe("none"));

    unmount();
    expect(document.documentElement.style.overscrollBehaviorY).toBe("");
  });

  it("starts Google sign-in without allowing implicit registration", async () => {
    renderRoute("/sign-in");

    const googleButton = await screen.findByRole("button", { name: /Continue with Google/i });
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

  it("shows Google callback errors on the originating page", async () => {
    renderRoute("/sign-in?error=access_denied");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google authentication was canceled.",
    );
  });

  it("shows invitation failures returned from Google registration", async () => {
    renderRoute("/register?error=REGISTRATION_REQUIRES_INVITATION");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Registration requires an invitation.",
    );
  });

  it("shows form errors inline on their invalid inputs", async () => {
    renderRoute("/sign-in");

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));

    const email = screen.getByRole("textbox", { name: "Email address" });
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAttribute("aria-describedby", "sign-in-email-error");
    expect(screen.getByText("Enter a valid email address.")).toHaveAttribute("role", "alert");
  });

  it("renders the protected app inside the workspace sidebar", async () => {
    mockActiveUser();
    renderRoute("/app");

    expect(
      await screen.findByRole("complementary", { name: "Workspace navigation" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Market Pulse" })).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByText("Complete your market setup")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Access admin" })).not.toBeInTheDocument();
  });

  it("renders the admin waitlist inside the workspace for administrators", async () => {
    mockActiveUser("admin");
    renderRoute("/app/admin");

    expect(await screen.findByRole("heading", { name: "Waitlist access" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Workspace navigation" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Access admin" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("keeps members out of the admin waitlist", async () => {
    mockActiveUser();
    renderRoute("/app/admin");

    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Waitlist access" })).not.toBeInTheDocument(),
    );
  });

  it("removes the previous admin waitlist route", async () => {
    mockActiveUser("admin");
    renderRoute("/admin/waitlist");

    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Waitlist access" })).not.toBeInTheDocument(),
    );
  });

  it("renders the waitlist and validation in French", async () => {
    overwriteGetLocale(() => "fr");
    renderRoute("/");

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
