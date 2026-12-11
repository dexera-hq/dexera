import type { Metadata } from "next";
import { type AuthSearchParams, authRoute } from "@/features/auth/auth-route";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function LoginRoute({ searchParams }: { searchParams: AuthSearchParams }) {
  return authRoute("sign-in", await searchParams);
}
