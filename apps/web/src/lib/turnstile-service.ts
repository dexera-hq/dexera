import { createElement, useContext } from "react";

import { Turnstile, type TurnstileProps } from "@/components/turnstile";

import { ApplicationServicesContext } from "./application-services";

export const ProductionTurnstile = Turnstile;

export function ApplicationTurnstile(props: TurnstileProps) {
  const TurnstileComponent =
    useContext(ApplicationServicesContext)?.Turnstile ?? ProductionTurnstile;
  return createElement(TurnstileComponent, props);
}
