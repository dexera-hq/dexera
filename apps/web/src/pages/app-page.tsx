import { Link } from "react-router-dom";

import { m } from "@/lib/i18n";

export function AppPage() {
  return null;
}

export function AccessDeniedPage() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[#f5f5f2] p-6 text-center">
      <div className="max-w-lg">
        <p className="font-mono text-[11px] tracking-[0.14em] text-[#6d6d67]">
          {m.access_denied_eyebrow()}
        </p>
        <h1 className="mt-4 font-display text-5xl tracking-[-0.04em]">{m.access_denied_title()}</h1>
        <p className="mt-5 text-[#6d6d67]">{m.access_denied_description()}</p>
        <Link to="/sign-in" className="mt-8 inline-flex bg-[#050505] px-6 py-4 text-[#f5f5f2]">
          {m.access_denied_action()}
        </Link>
      </div>
    </main>
  );
}
