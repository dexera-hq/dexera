import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import "@fontsource-variable/geist";
import "@fontsource-variable/inter";
import "@/components/arc/foundation.css";
import "./theme.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Dexera", template: "%s · Dexera" },
  description: "Crypto analysis, backtests and DEX trading in one workspace.",
};

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" data-accent="neutral">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
