import { describe, expect, it } from "vitest";

import { localizedLandingMetadata, localizedSignInUrl } from "./landing";

describe("localized landing metadata", () => {
  it("emits French metadata and canonical alternates", () => {
    const metadata = localizedLandingMetadata("fr", "https://dexera.test");
    expect(metadata.title).toContain("Anticipez les mouvements");
    expect(metadata.description).toContain("marchés financiers mondiaux");
    expect(metadata.links).toContain('rel="canonical" href="https://dexera.test/fr"');
    expect(metadata.links).toContain('hreflang="en" href="https://dexera.test/en"');
    expect(metadata.links).toContain('hreflang="x-default" href="https://dexera.test/en"');
  });

  it("builds a localized sign-in redirect", () => {
    expect(localizedSignInUrl("en", "https://dexera.test/en").href).toBe(
      "https://dexera.test/en/sign-in",
    );
  });
});
