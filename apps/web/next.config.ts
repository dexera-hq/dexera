import type { NextConfig } from "next";
import { ROUTES } from "./src/lib/routes";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
  transpilePackages: ["@dexera/api-client"],
  // The sign-in page moved to /login; keep old links working.
  async redirects() {
    return [{ source: "/sign-in", destination: ROUTES.login, permanent: true }];
  },
};

export default nextConfig;
