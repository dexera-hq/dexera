import type { Metadata } from "next";
import { type AuthSearchParams, authRoute } from "@/features/auth/auth-route";

export const metadata: Metadata = {
  title: "Create your account",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function SignupRoute({ searchParams }: { searchParams: AuthSearchParams }) {
  return authRoute("sign-up", await searchParams);
}
