import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental cache yet: every page is static or rendered per request.
export default defineCloudflareConfig();
