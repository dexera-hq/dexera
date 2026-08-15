import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { useAccess } from "@/lib/access-context";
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
        path="/app"
        element={
          <ProtectedRoute>
            <AppPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/waitlist"
        element={
          <ProtectedRoute admin>
            <AdminPage />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
