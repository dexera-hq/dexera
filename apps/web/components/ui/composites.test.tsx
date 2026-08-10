import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToastProvider, useToast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

describe("Composite controls", () => {
  it("operates menu and select choices with accessible roles", async () => {
    const user = userEvent.setup();
    const action = vi.fn();
    const { rerender } = render(
      <Menu defaultOpen>
        <MenuTrigger render={<Button />}>Actions</MenuTrigger>
        <MenuContent>
          <MenuItem onClick={action}>Inspect evidence</MenuItem>
        </MenuContent>
      </Menu>,
    );

    await user.click(screen.getByRole("menuitem", { name: "Inspect evidence" }));
    expect(action).toHaveBeenCalledOnce();

    rerender(
      <Select defaultValue="all" defaultOpen items={{ all: "All sessions", europe: "Europe" }}>
        <SelectTrigger aria-label="Session">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All sessions</SelectItem>
          <SelectItem value="europe">Europe</SelectItem>
        </SelectContent>
      </Select>,
    );
    await user.click(screen.getByRole("option", { name: "Europe" }));
    expect(screen.getByRole("combobox", { name: "Session" })).toHaveTextContent("Europe");
  });

  it("dismisses popovers with Escape and restores trigger focus", async () => {
    const user = userEvent.setup();
    render(
      <Popover>
        <PopoverTrigger render={<Button />}>Filters</PopoverTrigger>
        <PopoverContent>
          <PopoverTitle>Research filters</PopoverTitle>
        </PopoverContent>
      </Popover>,
    );
    const trigger = screen.getByRole("button", { name: "Filters" });
    await user.click(trigger);
    expect(screen.getByText("Research filters")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Research filters")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("provides visible tooltips and keyboard-addressable toast feedback", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider delay={0}>
        <ToastProvider>
          <FeedbackDemo />
        </ToastProvider>
      </TooltipProvider>,
    );

    expect(screen.getByRole("button", { name: "Help" })).toHaveAttribute("data-popup-open");

    await user.click(screen.getByRole("button", { name: "Create feedback" }));
    await waitFor(() => {
      expect(screen.getByText("Screen saved")).toBeVisible();
    });
    await user.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Screen saved")).not.toBeInTheDocument();
  });
});

function FeedbackDemo() {
  const { toast } = useToast();
  return (
    <div>
      <Tooltip defaultOpen>
        <TooltipTrigger render={<Button aria-label="Help" />}>?</TooltipTrigger>
        <TooltipContent>About freshness</TooltipContent>
      </Tooltip>
      <Button
        onClick={() => toast({ title: "Screen saved", description: "Fixture settings retained." })}
      >
        Create feedback
      </Button>
    </div>
  );
}
