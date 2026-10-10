import { type AlertId, API_ERRORS, isAlertId } from "@dexera/api-client";
import { failureResponse } from "./responses";

/** The `[alert]` segment of an alert route. */
export type AlertContext = { params: Promise<{ alert: string }> };

/**
 * The alert a route names, or undefined when the segment is not an alert id. A malformed id
 * names none of the person's alerts, so routes answer it as the API would: 404.
 */
export async function alertParam({ params }: AlertContext): Promise<AlertId | undefined> {
  const { alert } = await params;
  return isAlertId(alert) ? alert : undefined;
}

export const unknownAlert = () => failureResponse(API_ERRORS.unknown_alert);
