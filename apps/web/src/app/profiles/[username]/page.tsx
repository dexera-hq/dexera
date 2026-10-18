import { getPublicProfile } from "@dexera/api-client";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicProfilePage } from "@/features/settings/public-profile";
import { apiTransport } from "@/lib/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Public profile",
  robots: { index: false, follow: false },
};

export default async function PublicProfileRoute({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const result = await getPublicProfile(await apiTransport(), username);
  if (!result.ok) {
    if (result.status === 404) notFound();
    throw new Error("Public profiles are unavailable. Try again later.");
  }
  return <PublicProfilePage profile={result.data} />;
}
