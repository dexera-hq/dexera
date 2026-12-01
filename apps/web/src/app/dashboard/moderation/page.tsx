import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ModerationPage } from "@/features/moderation/moderation-page";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";

export const metadata: Metadata = { title: "Moderation", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Not there for members. What it shows, the API checks again on every request. */
export default async function ModerationRoute() {
  const account = await requireAccount(ROUTES.moderation);
  if (account.role === "member") notFound();
  return <ModerationPage />;
}
