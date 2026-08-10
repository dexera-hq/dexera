import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const isBuild = process.env.NODE_ENV === "production";

const nextConfig: NextConfig = {
  output: isBuild ? "export" : undefined,
  trailingSlash: true,
  images: { unoptimized: true },
  experimental: { rootParams: true },
  // eslint-disable-next-line @typescript-eslint/require-await
  async rewrites() {
    if (isBuild) {
      return [];
    }
    return [
      {
        source: "/api/:path*",
        destination: "http://127.0.0.1:8787/api/:path*",
      },
    ];
  },
};

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

export default withNextIntl(nextConfig);
