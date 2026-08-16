import { Turnstile as TurnstileWidget, type TurnstileInstance } from "@marsidev/react-turnstile";
import { forwardRef } from "react";

const siteKey = import.meta.env?.VITE_TURNSTILE_SITE_KEY ?? "1x00000000000000000000AA";

export const Turnstile = forwardRef<
  TurnstileInstance,
  { onSuccess: (token: string) => void; theme?: "light" | "dark" }
>(function Turnstile({ onSuccess, theme = "light" }, ref) {
  return (
    <TurnstileWidget
      ref={ref}
      siteKey={siteKey}
      onSuccess={onSuccess}
      onExpire={() => onSuccess("")}
      onError={() => onSuccess("")}
      options={{ appearance: "interaction-only", theme, size: "flexible" }}
      className="turnstile"
    />
  );
});
