"use client";

import type { ComponentProps } from "react";
import { AlertsPanel } from "@/features/alerts/alerts-panel";
import { Terminal, type ToolContext } from "@/features/terminal/terminal";

/** Alerts, after Era and Chat; new alerts start on the chart's market at its price. */
const tools = ({ instrument, currentPrice }: ToolContext) => [
  {
    id: "alerts",
    label: "Alerts",
    content: <AlertsPanel instrument={instrument.id} currentPrice={currentPrice} />,
  },
];

/** The terminal with the tool tabs other features supply. */
export function TerminalWithTools(props: Omit<ComponentProps<typeof Terminal>, "tools">) {
  return <Terminal {...props} tools={tools} />;
}
