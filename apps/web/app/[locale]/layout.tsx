import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import "../globals.css";

import { Providers } from "@/app/providers";
import { routing } from "@/i18n/routing";

export const dynamicParams = false;

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: Readonly<{ children: React.ReactNode; params: Promise<{ locale: string }> }>) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: "common" });

  return (
    <html lang={locale}>
      <body className={`${GeistSans.variable} ${GeistMono.variable}`}>
        <Providers
          toastLabels={{
            notifications: t("notifications"),
            dismissNotification: t("dismissNotification"),
          }}
        >
          {children}
        </Providers>
      </body>
    </html>
  );
}
