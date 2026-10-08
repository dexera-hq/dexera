import type { Metadata } from "next";
import { HealthCheck } from "@/components/health-check";

export const metadata: Metadata = {
  title: "Status",
  robots: { index: false, follow: false },
};

export default function StatusPage() {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-3xl flex-col justify-center px-6 py-12 sm:px-10">
      <h1 className="mb-10 text-5xl font-normal tracking-tight">Status</h1>
      <section
        aria-labelledby="api-heading"
        className="rounded-3xl border border-border bg-surface p-6 sm:p-8"
      >
        <h2 id="api-heading" className="text-2xl font-normal tracking-tight">
          API connection
        </h2>
        <p className="mt-3 max-w-lg leading-relaxed text-muted-foreground">
          Checks the path from the web application to the Rust API.
        </p>
        <HealthCheck />
      </section>
    </main>
  );
}
