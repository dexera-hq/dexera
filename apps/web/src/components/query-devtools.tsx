import { useEffect, useState, type ComponentType } from "react";

type QueryDevtoolsComponent = ComponentType<{ initialIsOpen?: boolean }>;
export type QueryDevtoolsLoader = () => Promise<{ default: QueryDevtoolsComponent }>;

const developmentQueryDevtoolsLoader: QueryDevtoolsLoader | null = import.meta.env.DEV
  ? () =>
      import("@tanstack/react-query-devtools").then(({ ReactQueryDevtools }) => ({
        default: ReactQueryDevtools,
      }))
  : null;

export function QueryDevtools({
  loader = developmentQueryDevtoolsLoader,
}: {
  loader?: QueryDevtoolsLoader | null;
}) {
  const [DevelopmentQueryDevtools, setDevelopmentQueryDevtools] =
    useState<QueryDevtoolsComponent | null>(null);

  useEffect(() => {
    if (!loader) return undefined;
    let active = true;
    void loader().then(({ default: component }) => {
      if (active) setDevelopmentQueryDevtools(() => component);
    });
    return () => {
      active = false;
    };
  }, [loader]);

  return DevelopmentQueryDevtools ? <DevelopmentQueryDevtools initialIsOpen={false} /> : null;
}
