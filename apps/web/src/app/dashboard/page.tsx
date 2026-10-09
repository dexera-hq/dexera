import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/server/account";

/** The terminal is the dashboard's first section. */
export default async function DashboardRoute() {
  await requireAccount("/dashboard");
  redirect("/dashboard/terminal");
}
