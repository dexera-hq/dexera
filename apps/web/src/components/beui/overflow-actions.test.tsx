import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OverflowActions } from "./overflow-actions";

describe("OverflowActions", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
  });

  it("keeps expanded actions scrollable and after the toggle in tab order", () => {
    render(
      <OverflowActions
        primaryActions={[]}
        overflowActions={[
          { id: "one", label: "First action" },
          { id: "two", label: "Second action" },
        ]}
        openLabel="Open actions"
        closeLabel="Close actions"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open actions" }));

    const toggle = screen.getByRole("button", { name: "Close actions" });
    const firstAction = screen.getByRole("button", { name: "First action" });
    expect(toggle.compareDocumentPosition(firstAction) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(toggle.parentElement).toHaveClass("max-w-full", "overflow-x-auto");
  });
});
