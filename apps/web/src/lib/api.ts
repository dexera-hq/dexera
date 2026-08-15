import type { AppType } from "@dexera/api";
import { hc } from "hono/client";

const apiUrl = import.meta.env.VITE_API_URL ?? "http://localhost:8787";

export const api = hc<AppType>(apiUrl);
