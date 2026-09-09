import { lazy, Suspense, type ReactNode, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";

import { Loader } from "@/components/beui/loader";
import { useAccess } from "@/lib/access-context";
import { getLocale, m } from "@/lib/i18n";

const WorkspaceLayout = lazy(() =>
  import("@/components/workspace-layout").then(({ WorkspaceLayout }) => ({
    default: WorkspaceLayout,
  })),
);
const AdminPage = lazy(() =>
  import("@/pages/admin-page").then(({ AdminPage }) => ({ default: AdminPage })),
);
const AppPage = lazy(() =>
  import("@/pages/app-page").then(({ AppPage }) => ({ default: AppPage })),
);
const CryptoPage = lazy(() =>
  import("@/pages/crypto-page").then(({ CryptoPage }) => ({ default: CryptoPage })),
);
const AccessDeniedPage = lazy(() =>
  import("@/pages/app-page").then(({ AccessDeniedPage }) => ({ default: AccessDeniedPage })),
);
const ForgotPasswordPage = lazy(() =>
  import("@/pages/forgot-password-page").then(({ ForgotPasswordPage }) => ({
    default: ForgotPasswordPage,
  })),
);
const RegisterPage = lazy(() =>
  import("@/pages/register-page").then(({ RegisterPage }) => ({ default: RegisterPage })),
);
const ResetPasswordPage = lazy(() =>
  import("@/pages/reset-password-page").then(({ ResetPasswordPage }) => ({
    default: ResetPasswordPage,
  })),
);
const SignInPage = lazy(() =>
  import("@/pages/sign-in-page").then(({ SignInPage }) => ({ default: SignInPage })),
);
const VerifyEmailPage = lazy(() =>
  import("@/pages/verify-email-page").then(({ VerifyEmailPage }) => ({
    default: VerifyEmailPage,
  })),
);
const WaitlistPage = lazy(() =>
  import("@/pages/waitlist-page").then(({ WaitlistPage }) => ({ default: WaitlistPage })),
);

function LoadingScreen() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[#050505] text-[#f5f5f2]">
      <div className="flex flex-col items-center gap-3">
        <Loader variant="morph" size={36} label={m.common_loading()} />
        <span className="font-mono text-[10px] tracking-[0.16em]">DEXERA</span>
      </div>
    </main>
  );
}

function RouteMetadata() {
  const location = useLocation();

  useEffect(() => {
    const fallbackMetadata = {
      title: m.meta_waitlist_title(),
      description: m.meta_waitlist_description(),
    };
    const metadata = new Map<string, { title: string; description: string }>([
      ["/", fallbackMetadata],
      ["/sign-in", { title: m.meta_sign_in_title(), description: m.meta_waitlist_description() }],
      ["/register", { title: m.meta_register_title(), description: m.register_description() }],
      ["/forgot-password", { title: m.meta_forgot_title(), description: m.forgot_description() }],
      ["/reset-password", { title: m.meta_reset_title(), description: m.reset_description() }],
      [
        "/verify-email",
        { title: m.meta_verify_title(), description: m.verify_success_description() },
      ],
      ["/app", { title: m.meta_app_title(), description: m.meta_waitlist_description() }],
      ["/app/admin", { title: m.meta_admin_title(), description: m.admin_title() }],
      [
        "/access-denied",
        { title: m.meta_access_denied_title(), description: m.access_denied_description() },
      ],
    ]);
    const current = metadata.get(location.pathname) ?? fallbackMetadata;
    document.documentElement.lang = getLocale();
    document.title = `${current.title} · Dexera`;
    document
      .querySelector<HTMLMetaElement>('meta[name="description"]')
      ?.setAttribute("content", current.description);
    document
      .querySelector<HTMLMetaElement>('meta[name="robots"]')
      ?.setAttribute("content", location.pathname === "/" ? "index,follow" : "noindex,nofollow");
  }, [location.pathname]);

  return null;
}

function RootRoute() {
  const { loading, user, waitlistEnabled } = useAccess();
  if (loading) return <LoadingScreen />;
  if (user?.accessStatus === "revoked") return <Navigate to="/access-denied" replace />;
  if (user) return <Navigate to="/app" replace />;
  return waitlistEnabled ? <WaitlistPage /> : <Navigate to="/sign-in" replace />;
}

function ProtectedRoute({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
  const { loading, user } = useAccess();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/sign-in" replace />;
  if (user.accessStatus === "revoked") return <Navigate to="/access-denied" replace />;
  if (admin && user.role !== "admin") return <Navigate to="/app" replace />;
  return children;
}

function PublicAuthRoute({ children }: { children: ReactNode }) {
  const { loading, user } = useAccess();
  if (loading) return <LoadingScreen />;
  if (user?.accessStatus === "active") return <Navigate to="/app" replace />;
  return children;
}

export function App() {
  return (
    <>
      <RouteMetadata />
      <Suspense fallback={<LoadingScreen />}>
        <Routes>
          <Route path="/" element={<RootRoute />} />
          <Route path="/waitlist" element={<WaitlistPage />} />
          <Route
            path="/sign-in"
            element={
              <PublicAuthRoute>
                <SignInPage />
              </PublicAuthRoute>
            }
          />
          <Route
            path="/register"
            element={
              <PublicAuthRoute>
                <RegisterPage />
              </PublicAuthRoute>
            }
          />
          <Route
            path="/forgot-password"
            element={
              <PublicAuthRoute>
                <ForgotPasswordPage />
              </PublicAuthRoute>
            }
          />
          <Route
            path="/reset-password"
            element={
              <PublicAuthRoute>
                <ResetPasswordPage />
              </PublicAuthRoute>
            }
          />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/access-denied" element={<AccessDeniedPage />} />
          <Route
            element={
              <ProtectedRoute>
                <WorkspaceLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/app" element={<AppPage />} />
            <Route path="/app/crypto" element={<CryptoPage />} />
            <Route
              path="/app/admin"
              element={
                <ProtectedRoute admin>
                  <AdminPage />
                </ProtectedRoute>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}
