import { PASSWORD_MAX_LENGTH } from "@dexera/contracts";
import { describe, expect, it } from "vitest";

import { validateEmail, validatePassword, validationMessage } from "./contract-validation";

describe("localized contract validation", () => {
  it("maps schema issues to localized messages", () => {
    expect(validateEmail("not-an-email")).toBe("Enter a valid email address.");
    expect(validatePassword("short")).toBe("Use at least eight characters.");
    expect(validatePassword("x".repeat(PASSWORD_MAX_LENGTH + 1))).toBe(
      "Use no more than 128 characters.",
    );
  });

  it("accepts valid values and falls back for unknown validation codes", () => {
    expect(validateEmail("member@example.com")).toBe("");
    expect(validatePassword("valid-password")).toBe("");
    expect(validationMessage("unknown", () => "fallback")).toBe("fallback");
  });
});
