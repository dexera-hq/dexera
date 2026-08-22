import { afterEach, describe, expect, it } from "vitest";

import {
  deLocalizeUrl,
  getLocaleForUrl,
  localizeUrl,
  overwriteGetLocale,
} from "../paraglide/runtime.js";
import { m } from "./i18n";

afterEach(() => overwriteGetLocale(() => "en"));

describe("localized URLs and messages", () => {
  it("round-trips paths while preserving search parameters and hashes", () => {
    const french = localizeUrl("https://dexera.test/register?invite=token#details", {
      locale: "fr",
    });
    expect(french.pathname).toBe("/fr/register");
    expect(french.search).toBe("?invite=token");
    expect(french.hash).toBe("#details");
    expect(deLocalizeUrl(french).pathname).toBe("/register");
    expect(getLocaleForUrl(french)).toBe("fr");
  });

  it("uses explicit French catalog messages", () => {
    overwriteGetLocale(() => "fr");
    expect(m.sign_in_title()).toBe("Connectez-vous à Dexera");
    expect(
      m.admin_confirm_single({ action: "Suspendre", email: "personne@example.com" }),
    ).toContain("personne@example.com");
  });
});
