"use client";

import * as React from "react";
import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import { CheckCircle2, CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

type ToastTone = "neutral" | "success" | "warning" | "error";

interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  timeout?: number;
}

interface ToastApi {
  toast: (input: ToastInput) => string;
  dismiss: (id: string) => void;
}

interface ToastLabels {
  notifications: string;
  dismissNotification: string;
}

function ToastProvider({
  children,
  labels = { notifications: "Notifications", dismissNotification: "Dismiss notification" },
}: {
  children: React.ReactNode;
  labels?: ToastLabels;
}) {
  return (
    <ToastPrimitive.Provider limit={4} timeout={5000}>
      {children}
      <ToastViewport labels={labels} />
    </ToastPrimitive.Provider>
  );
}

function useToast(): ToastApi {
  const manager = ToastPrimitive.useToastManager();

  return React.useMemo(
    () => ({
      toast: ({ title, description, tone = "neutral", timeout }: ToastInput) =>
        manager.add({ title, description, type: tone, timeout }),
      dismiss: (id: string) => {
        manager.close(id);
      },
    }),
    [manager],
  );
}

const toneIcon = {
  neutral: Info,
  success: CheckCircle2,
  warning: TriangleAlert,
  error: CircleAlert,
} as const;

function ToastViewport({ labels }: { labels: ToastLabels }) {
  const manager = ToastPrimitive.useToastManager();
  const { toasts } = manager;
  const reduceMotion = useReducedMotion();

  return (
    <ToastPrimitive.Portal>
      <ToastPrimitive.Viewport
        aria-label={labels.notifications}
        className="fixed right-3 bottom-3 z-[80] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col-reverse gap-2 outline-none"
      >
        {toasts.map((toast) => {
          const tone = (toast.type ?? "neutral") as ToastTone;
          const Icon = toneIcon[tone];
          return (
            <ToastPrimitive.Root
              key={toast.id}
              toast={toast}
              data-tone={tone}
              className="overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-[var(--shadow-overlay)] data-[tone=error]:border-[#f0c4ca] data-[tone=success]:border-[#b9e2c2] data-[tone=warning]:border-[#f1d89a]"
            >
              <ToastPrimitive.Content
                data-slot="toast-content"
                render={
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ duration: reduceMotion ? 0.01 : 0.16, ease: "easeOut" }}
                  />
                }
                className="grid grid-cols-[auto_1fr_auto] items-start gap-2.5 p-3"
              >
                <Icon aria-hidden="true" className="mt-0.5 size-4 text-muted-foreground" />
                <div className="min-w-0">
                  <ToastPrimitive.Title className="text-sm font-semibold" />
                  <ToastPrimitive.Description className="mt-0.5 text-xs leading-5 text-muted-foreground" />
                </div>
                <button
                  type="button"
                  aria-label={labels.dismissNotification}
                  onClick={() => {
                    manager.close(toast.id);
                  }}
                  className="grid size-7 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
                >
                  <X />
                </button>
              </ToastPrimitive.Content>
            </ToastPrimitive.Root>
          );
        })}
      </ToastPrimitive.Viewport>
    </ToastPrimitive.Portal>
  );
}

export { ToastProvider, useToast };
export type { ToastApi, ToastInput, ToastLabels, ToastTone };
