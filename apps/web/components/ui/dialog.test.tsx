import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DialogContent, DialogRoot, DialogTrigger } from "@/components/ui/dialog";

describe("Dialog", () => {
  it("has an accessible name, closes with Escape, and restores focus", async () => {
    const user = userEvent.setup();
    render(
      <DialogRoot>
        <DialogTrigger>Open details</DialogTrigger>
        <DialogContent title="Foundation details" description="Fixture-backed application shell." />
      </DialogRoot>,
    );

    const trigger = screen.getByRole("button", { name: "Open details" });
    trigger.focus();
    await user.keyboard("{Enter}");

    expect(screen.getByRole("dialog", { name: "Foundation details" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
