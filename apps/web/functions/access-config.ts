import { accessConfigResponseSchema, type AccessConfigResponse } from "@dexera/contracts";

type ServiceBinding = Pick<Fetcher, "fetch">;

export async function fetchAccessConfig(
  binding: ServiceBinding,
): Promise<AccessConfigResponse | null> {
  try {
    const response = await binding.fetch("https://dexera-api/access/config");
    if (!response.ok) return null;
    const result = accessConfigResponseSchema.safeParse(await response.json());
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
