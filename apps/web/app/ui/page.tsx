import type { Metadata } from "next";

import { AppShell } from "@/components/patterns/app-shell";

export const metadata: Metadata = {
  title: "Dexera UI system",
  description: "Dexera design-system and FX Explorer interaction showcase.",
};

export default function UiPage() {
  return <AppShell />;
}
