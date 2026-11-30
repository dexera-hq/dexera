import { failureMessage } from "@/lib/web-client";
import { CooldownText } from "./cooldown";
import { cooldownOf } from "./use-cooldown";

/** Why a save failed, counting down when a limit refused it. */
export function failureReason(error: unknown, fallback?: string) {
  const cooldown = cooldownOf(error);
  return cooldown ? <CooldownText cooldown={cooldown} /> : failureMessage(error, fallback);
}
