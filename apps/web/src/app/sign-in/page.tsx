import type { Metadata } from "next";
import { SignIn } from "@/features/auth/sign-in";
import { currentAccount } from "@/lib/server/account";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function SignInRoute() {
  const account = await currentAccount();
  return <SignIn account={account?.email ?? null} />;
}
