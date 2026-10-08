// Bindings declared in wrangler.jsonc. Keep in sync when bindings change.
interface CloudflareEnv {
  API?: { fetch(request: Request): Promise<Response> };
}
