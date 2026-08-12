import type { Metadata } from "next";
import Image from "next/image";
import { ArrowRight, BookOpen } from "lucide-react";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { LocaleSelector } from "@/components/patterns/locale-selector";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { localeRegistry, type Locale } from "@/i18n/config";
import { Link } from "@/i18n/navigation";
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
  const t = await getTranslations({ locale, namespace: "metadata.home" });
  return buildPageMetadata({
    locale,
    routeId: "home",
    title: t("title"),
    description: t("description"),
  });
}

export default async function HomePage({ params }: PageProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "home" });
  const common = await getTranslations({ locale, namespace: "common.localeSelector" });
  const messages = await getMessages({ locale });
  const labels = Object.fromEntries(
    localeRegistry.map((entry) => [entry.id, common(entry.id)]),
  ) as Record<Locale, string>;

  return (
    <NextIntlClientProvider locale={locale} messages={{ common: messages.common }} timeZone="UTC">
      <main className="grid min-h-dvh place-items-center bg-background p-5">
        <section className="surface-grid w-full max-w-xl overflow-hidden rounded-xl border bg-card p-6 shadow-xs sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <Image
                src="/brand/dexera-logo.png"
                alt=""
                width={40}
                height={40}
                className="size-10 rounded-lg"
                priority
              />
              <div>
                <p className="font-semibold tracking-[-0.025em]">DEXERA</p>
                <p className="text-xs text-muted-foreground">{t("marketIntelligence")}</p>
              </div>
            </div>
            <LocaleSelector locale={locale} label={common("label")} labels={labels} />
          </div>

          <Badge variant="accent" className="mt-10">
            {t("badge")}
          </Badge>
          <h1 className="mt-3 text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">
            {t("title")}
          </h1>
          <p className="mt-3 max-w-md text-sm leading-6 text-muted-foreground">
            {t("description")}
          </p>

          <div className="mt-7 flex flex-wrap gap-2">
            <Link href="/dashboard/" className={buttonVariants({ size: "lg" })}>
              {t("openDashboard")}
              <ArrowRight aria-hidden="true" />
            </Link>
            <Link href="/ui/" className={buttonVariants({ variant: "outline", size: "lg" })}>
              <BookOpen aria-hidden="true" />
              {t("viewUi")}
            </Link>
          </div>
        </section>
      </main>
    </NextIntlClientProvider>
  );
}
