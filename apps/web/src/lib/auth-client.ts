import { supportedLocales } from "@dexera/contracts";
import { inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { apiUrl } from "./api";

const authClientOptions = {
  baseURL: apiUrl,
  basePath: "/api/auth",
  fetchOptions: { credentials: "include" as const },
  plugins: [
    inferAdditionalFields({
      user: {
        locale: { type: [...supportedLocales], input: true },
      },
    }),
  ],
};

export const authClient = createAuthClient(authClientOptions);

export const authClientWithoutRedirect = createAuthClient({
  ...authClientOptions,
  disableDefaultFetchPlugins: true,
});
