import { lazy, Suspense } from "react";

const DevelopmentQueryDevtools = import.meta.env.DEV
  ? lazy(() =>
      import("@tanstack/react-query-devtools").then(({ ReactQueryDevtools }) => ({
        default: ReactQueryDevtools,
      })),
    )
  : null;

export function QueryDevtools() {
  if (!DevelopmentQueryDevtools) return null;
  return (
    <Suspense fallback={null}>
      <DevelopmentQueryDevtools initialIsOpen={false} />
    </Suspense>
  );
}
