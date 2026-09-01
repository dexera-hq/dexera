import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { passwordStrength, SignUpForm, type SignUpErrors, type SignUpValues } from "./signup-form";

const copy = {
  nameLabel: "Full name",
  namePlaceholder: "Ada Lovelace",
  emailLabel: "Work email",
  emailPlaceholder: "you@example.com",
  passwordLabel: "Password",
  passwordPlaceholder: "At least 8 characters",
  confirmPasswordLabel: "Confirm password",
  confirmPasswordPlaceholder: "Enter it again",
  termsLabel: "Accept terms",
  showPasswordLabel: "Show passwords",
  hidePasswordLabel: "Hide passwords",
  strengthLabel: "Strength",
  strengthLevels: ["Too short", "Weak", "Fair", "Good", "Strong"],
  loadingLabel: "Creating",
  successLabel: "Created",
  errorLabel: "Try again",
} as const;

function validate(values: SignUpValues): SignUpErrors {
  return {
    ...(!values.name ? { name: "Enter your name" } : {}),
    ...(!values.email.includes("@") ? { email: "Enter a valid email" } : {}),
    ...(values.password.length < 8 ? { password: "Use at least 8 characters" } : {}),
    ...(values.confirmPassword !== values.password
      ? { confirmPassword: "Passwords do not match" }
      : {}),
    ...(!values.terms ? { terms: "Accept the terms" } : {}),
  };
}

describe("SignUpForm", () => {
  it("keeps strength and confirmation client-side before submitting valid values", async () => {
    const onSubmit = vi.fn();
    render(
      <SignUpForm
        validate={validate}
        copy={copy}
        title="Create account"
        description="Join Dexera"
        submitLabel="Create account"
        onSubmit={onSubmit}
      />,
    );

    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada" } });
    fireEvent.change(screen.getByLabelText("Work email"), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "VeryLongPassword1!" },
    });
    await waitFor(() => expect(screen.getByText("Strength: Strong")).toBeVisible());
    expect(passwordStrength("VeryLongPassword1!")).toBe(4);

    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "different" },
    });
    fireEvent.blur(screen.getByLabelText("Confirm password"));
    expect(screen.getByText("Passwords do not match")).toHaveAttribute("role", "alert");
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "VeryLongPassword1!" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Accept terms" }));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(onSubmit).toHaveBeenCalledWith({
      name: "Ada",
      email: "ada@example.com",
      password: "VeryLongPassword1!",
      confirmPassword: "VeryLongPassword1!",
      terms: true,
    });
  });

  it("surfaces external errors without an internal blur or submit", () => {
    render(
      <SignUpForm
        validate={validate}
        externalErrors={{ terms: "Accept terms before continuing with Google" }}
        copy={copy}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Accept terms before continuing with Google",
    );
  });

  it("blocks submission while the form is disabled", () => {
    const onSubmit = vi.fn();
    render(
      <SignUpForm
        validate={validate}
        copy={copy}
        defaultValues={{
          name: "Ada",
          email: "ada@example.com",
          password: "VeryLongPassword1!",
          confirmPassword: "VeryLongPassword1!",
          terms: true,
        }}
        disabled
        submitLabel="Create account"
        onSubmit={onSubmit}
      />,
    );

    const submit = screen.getByRole("button", { name: "Create account" });
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
