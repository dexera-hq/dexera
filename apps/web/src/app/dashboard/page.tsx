import { redirect } from "next/navigation";
import { FIRST_SECTION } from "@/features/dashboard/nav";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";

/** The dashboard opens on its first section. */
export default async function DashboardRoute() {
  await requireAccount(ROUTES.dashboard);
  redirect(FIRST_SECTION);
}
