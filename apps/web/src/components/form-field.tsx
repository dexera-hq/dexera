import type { ReactNode } from "react";

import { LiveMessage } from "@/components/live-message";
import { cn } from "@/lib/utils";

export function FormField({
  id,
  label,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-invalid={Boolean(error)} className={cn("flex flex-col gap-2", className)}>
      <label htmlFor={id} className="px-1 text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
      <LiveMessage id={`${id}-error`} role="alert" className="text-destructive">
        {error}
      </LiveMessage>
    </div>
  );
}
