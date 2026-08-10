import type { MetadataRoute } from "next";

import { getPublicOrigin } from "@/i18n/origin";

export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  const origin = getPublicOrigin();
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: new URL("/sitemap.xml", origin).toString(),
  };
}
