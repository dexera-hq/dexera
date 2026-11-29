import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SettingsPage } from "@/features/settings/settings-page";

export const metadata: Metadata = { title: "Settings", robots: { index: false, follow: false } };

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <SettingsPage>{children}</SettingsPage>;
}
