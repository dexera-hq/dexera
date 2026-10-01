import { HealthCheck } from "@/components/health-check";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-3xl flex-col justify-center px-6 py-12 sm:px-10">
      <header className="mb-12">
        <p className="mb-4 text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Development workspace
        </p>
        <h1 className="text-5xl font-semibold tracking-tight sm:text-7xl">Dexera</h1>
      </header>
      <section
        aria-labelledby="foundation-heading"
        className="rounded-2xl border border-border bg-muted p-6 sm:p-8"
      >
        <h2 id="foundation-heading" className="text-2xl font-medium tracking-tight">
          Foundation ready
        </h2>
        <p className="mt-3 max-w-lg leading-relaxed text-muted-foreground">
          A starting point for Dexera. Check the connection between the web application and the API.
        </p>
        <HealthCheck />
      </section>
      <footer className="mt-8 text-sm text-muted-foreground">Dexera · Repository foundation</footer>
    </main>
  );
}
