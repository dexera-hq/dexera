import type { ReactElement, ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import {
  render,
  renderHook,
  type RenderHookOptions,
  type RenderOptions,
} from "@testing-library/react";

import type { Locale } from "@/i18n/config";
import enMessages from "@/i18n/messages/en-US.json";
import frMessages from "@/i18n/messages/fr-FR.json";

const messages = { "en-US": enMessages, "fr-FR": frMessages } as const;

function IntlWrapper({ children, locale = "en-US" }: { children: ReactNode; locale?: Locale }) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages[locale]} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}

function renderWithIntl(
  ui: ReactElement,
  locale: Locale = "en-US",
  options?: Omit<RenderOptions, "wrapper">,
) {
  return render(ui, {
    wrapper: ({ children }) => <IntlWrapper locale={locale}>{children}</IntlWrapper>,
    ...options,
  });
}

function renderHookWithIntl<Result, Props>(
  callback: (props: Props) => Result,
  locale: Locale = "en-US",
  options?: Omit<RenderHookOptions<Props>, "wrapper">,
) {
  return renderHook(callback, {
    wrapper: ({ children }) => <IntlWrapper locale={locale}>{children}</IntlWrapper>,
    ...options,
  });
}

export { IntlWrapper, renderHookWithIntl, renderWithIntl };
