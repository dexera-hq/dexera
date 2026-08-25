import { useContext } from "react";

import { applicationApi } from "./api";
import { ApplicationServicesContext } from "./application-services";

export const productionApplicationApi = applicationApi;

export function useApplicationApi() {
  return useContext(ApplicationServicesContext)?.api ?? productionApplicationApi;
}
