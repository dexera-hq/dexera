import { AnimatePresence, motion } from "motion/react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import * as React from "react";

import { useMotionPreference } from "@/components/motion-provider";
import { cn } from "@/lib/utils";

type CheckedState = boolean | "indeterminate";

function Checkbox({
  className,
  checked,
  defaultChecked,
  onCheckedChange,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  const reduceMotion = useMotionPreference();
  const [internalChecked, setInternalChecked] = React.useState<CheckedState>(
    defaultChecked ?? false,
  );
  const visualChecked = checked ?? internalChecked;
  const checkedProps =
    checked !== undefined ? { checked } : defaultChecked !== undefined ? { defaultChecked } : {};

  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer size-4 shrink-0 rounded-[4px] border border-input shadow-xs transition-[background-color,border-color,box-shadow] duration-150 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground dark:bg-input/30 dark:aria-invalid:ring-destructive/40 dark:data-[state=checked]:bg-primary dark:data-[state=indeterminate]:bg-primary",
        className,
      )}
      {...checkedProps}
      onCheckedChange={(nextChecked) => {
        if (checked === undefined) setInternalChecked(nextChecked);
        onCheckedChange?.(nextChecked);
      }}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        forceMount
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current"
      >
        <AnimatePresence initial={false} mode="wait">
          {visualChecked !== false ? (
            <motion.svg
              key={String(visualChecked)}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3.5"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.1 }}
            >
              <motion.path
                d={visualChecked === "indeterminate" ? "M5 12h14" : "m4 12 5 5L20 6"}
                initial={reduceMotion ? { pathLength: 1 } : { pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: reduceMotion ? 0 : 0.24, ease: "easeOut" }}
              />
            </motion.svg>
          ) : null}
        </AnimatePresence>
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
