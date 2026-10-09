import type { Metadata } from "next";
import { StatusPage } from "@/features/status/status-page";

export const metadata: Metadata = {
  title: "Status",
  robots: { index: false, follow: false },
};

export default function StatusRoute() {
  return <StatusPage />;
}
