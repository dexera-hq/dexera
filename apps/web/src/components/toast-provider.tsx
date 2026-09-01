import { createContext, type ReactNode, useContext, useMemo } from "react";

import { AnimatedToastStack, useAnimatedToastStack } from "@/components/beui/animated-toast-stack";
import { m } from "@/lib/i18n";

type ToastOptions = { description?: ReactNode };

type ToastApi = {
  success: (title: ReactNode, options?: ToastOptions) => string;
  warning: (title: ReactNode, options?: ToastOptions) => string;
  error: (title: ReactNode, options?: ToastOptions) => string;
};

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const stack = useAnimatedToastStack({ limit: 6 });
  const { showToast } = stack;
  const value = useMemo<ToastApi>(
    () => ({
      success: (title, options) =>
        showToast({ title, description: options?.description, status: "success" }),
      warning: (title, options) =>
        showToast({ title, description: options?.description, status: "warning" }),
      error: (title, options) =>
        showToast({ title, description: options?.description, status: "error" }),
    }),
    [showToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <AnimatedToastStack
        toasts={stack.toasts}
        onDismiss={stack.dismissToast}
        position="bottom-right"
        placement="fixed"
        maxVisible={4}
        dismissLabel={m.common_dismiss_toast()}
      />
    </ToastContext.Provider>
  );
}

export function useToast() {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast must be used within ToastProvider");
  return value;
}
