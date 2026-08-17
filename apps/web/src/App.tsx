import { type ReactNode, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";

import { WorkspaceLayout } from "@/components/workspace-layout";
import { useAccess } from "@/lib/access-context";
import { getLocale, m } from "@/lib/i18n";
import { AdminPage } from "@/pages/admin-page";
import { AccessDeniedPage, AppPage } from "@/pages/app-page";
import { ForgotPasswordPage } from "@/pages/forgot-password-page";
import { RegisterPage } from "@/pages/register-page";
import { ResetPasswordPage } from "@/pages/reset-password-page";
import { SignInPage } from "@/pages/sign-in-page";
import { VerifyEmailPage } from "@/pages/verify-email-page";
import { WaitlistPage } from "@/pages/waitlist-page";

function LoadingScreen() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[#050505] text-[#f5f5f2]">
      <span className="font-mono text-[10px] tracking-[0.16em]">DEXERA</span>
    </main>
  );
}

function RouteMetadata() {
  const location = useLocation();

  useEffect(() => {
    const metadata: Record<string, { title: string; description: string }> = {
      "/": { title: m.meta_waitlist_title(), description: m.meta_waitlist_description() },
      "/sign-in": { title: m.meta_sign_in_title(), description: m.meta_waitlist_description() },
      "/register": { title: m.meta_register_title(), description: m.register_description() },
      "/forgot-password": { title: m.meta_forgot_title(), description: m.forgot_description() },
      "/reset-password": { title: m.meta_reset_title(), description: m.reset_description() },
      "/verify-email": {
        title: m.meta_verify_title(),
        description: m.verify_success_description(),
      },
      "/app": { title: m.meta_app_title(), description: m.meta_waitlist_description() },
      "/admin/waitlist": { title: m.meta_admin_title(), description: m.admin_title() },
      "/access-denied": {
        title: m.meta_access_denied_title(),
        description: m.access_denied_description(),
      },
    };
    const current = metadata[location.pathname] ?? metadata["/"]!;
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
          <Route
            path="/admin/waitlist"
            element={
              <ProtectedRoute admin>
                <AdminPage />
              </ProtectedRoute>
            }
          />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
