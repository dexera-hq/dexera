import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

describe("Dexera UI primitives", () => {
  it("renders stable button, badge, and input variants and states", () => {
    render(
      <div>
        <Button variant="destructive" disabled>
          Delete
        </Button>
        <Badge variant="warning">Delayed</Badge>
        <Input aria-label="Invalid input" aria-invalid="true" />
      </div>,
    );

    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(screen.getByText("Delayed")).toHaveAttribute("data-variant", "warning");
    expect(screen.getByRole("textbox", { name: "Invalid input" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("operates checkbox, switch, and tabs with the keyboard", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <Checkbox aria-label="Select row" />
        <Switch aria-label="Auto-refresh" />
        <Tabs defaultValue="one">
          <TabsList>
            <TabsTrigger value="one">One</TabsTrigger>
            <TabsTrigger value="two">Two</TabsTrigger>
          </TabsList>
          <TabsContent value="one">First panel</TabsContent>
          <TabsContent value="two">Second panel</TabsContent>
        </Tabs>
      </div>,
    );

    const checkbox = screen.getByRole("checkbox", { name: "Select row" });
    checkbox.focus();
    await user.keyboard(" ");
    expect(checkbox).toBeChecked();

    const toggle = screen.getByRole("switch", { name: "Auto-refresh" });
    toggle.focus();
    await user.keyboard(" ");
    expect(toggle).toBeChecked();

    const firstTab = screen.getByRole("tab", { name: "One" });
    firstTab.focus();
    await user.keyboard("{ArrowRight}");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("tab", { name: "Two" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Second panel")).toBeVisible();
  });
});
