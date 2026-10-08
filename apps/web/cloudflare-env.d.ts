// Bindings the application code reads, declared in wrangler.jsonc. A harness test checks that
// every binding named here exists there.
interface CloudflareEnv {
  API?: { fetch(request: Request): Promise<Response> };
}
