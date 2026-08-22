import type { ReactNode } from "react";

import { AnimatedMessage } from "@/components/animated-message";
import { Field, FieldLabel } from "@/components/ui/field";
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
    <Field data-invalid={Boolean(error)} className={cn("gap-2", className)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      <AnimatedMessage id={`${id}-error`} role="alert" className="text-destructive">
        {error}
      </AnimatedMessage>
    </Field>
  );
}
