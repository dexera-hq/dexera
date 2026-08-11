import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { CatalogDashboard } from "./_components/catalog-dashboard";
import { DashboardShell } from "./_components/dashboard-shell";
import { buildPageMetadata } from "@/i18n/metadata";
import { routing } from "@/i18n/routing";

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

interface PageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "metadata.dashboard" });
  return buildPageMetadata({
    locale,
    routeId: "dashboard",
    title: t("title"),
    description: t("description"),
  });
}

export default async function DashboardPage({ params }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  const messages = await getMessages({ locale });

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={{ common: messages.common, dashboard: messages.dashboard, ui: messages.ui }}
      timeZone="UTC"
    >
      <DashboardShell>
        <CatalogDashboard />
      </DashboardShell>
    </NextIntlClientProvider>
  );
}
