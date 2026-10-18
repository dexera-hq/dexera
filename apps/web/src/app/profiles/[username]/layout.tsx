import type { ReactNode } from "react";
import { PublicProfileLayout } from "@/features/settings/public-profile";

export default function ProfileLayout({ children }: { children: ReactNode }) {
  return <PublicProfileLayout>{children}</PublicProfileLayout>;
}
