import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignIn } from "@/features/auth/sign-in";
import { displayName } from "@/lib/account";
import { safeNext } from "@/lib/login";
import { currentAccount } from "@/lib/server/account";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function LoginRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, account] = await Promise.all([searchParams, currentAccount()]);
  const next = safeNext(params.next);
  // Already signed in and sent here by a dashboard page: go straight back.
  if (account && next) redirect(next);
  return <SignIn account={account ? displayName(account) : null} next={next} />;
}
