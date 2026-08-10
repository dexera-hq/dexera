"use client";

import { MotionConfig } from "motion/react";

import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";

interface ProvidersProps {
  children: React.ReactNode;
  toastLabels: {
    notifications: string;
    dismissNotification: string;
  };
}

export function Providers({ children, toastLabels }: ProvidersProps) {
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.16, ease: "easeOut" }}>
      <TooltipProvider delay={350}>
        <ToastProvider labels={toastLabels}>{children}</ToastProvider>
      </TooltipProvider>
    </MotionConfig>
  );
}
