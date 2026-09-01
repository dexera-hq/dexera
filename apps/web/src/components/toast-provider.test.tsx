import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ToastProvider, useToast } from "./toast-provider";

function ToastActions() {
  const toast = useToast();
  return (
    <div>
      <button type="button" onClick={() => toast.success("Saved")}>
        Success
      </button>
      <button type="button" onClick={() => toast.warning("Delayed")}>
        Warning
      </button>
      <button type="button" onClick={() => toast.error("Failed")}>
        Error
      </button>
    </div>
  );
}

describe("ToastProvider", () => {
  it("announces success, warning, and error notifications with distinct statuses", () => {
    render(
      <ToastProvider>
        <ToastActions />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Success" }));
    fireEvent.click(screen.getByRole("button", { name: "Warning" }));
    fireEvent.click(screen.getByRole("button", { name: "Error" }));

    const liveRegion = screen.getByRole("status");
    expect(liveRegion).toHaveTextContent("Saved");
    expect(liveRegion).toHaveTextContent("Delayed");
    expect(liveRegion).toHaveTextContent("Failed");
    expect(liveRegion.querySelector('[data-toast-status-icon="success"]')).not.toBeNull();
    expect(liveRegion.querySelector('[data-toast-status-icon="warning"]')).not.toBeNull();
    expect(liveRegion.querySelector('[data-toast-status-icon="error"]')).not.toBeNull();
  });
});
