import type { Bindings } from "../src";

declare module "cloudflare:workers" {
  interface ProvidedEnv extends Bindings {}
}
