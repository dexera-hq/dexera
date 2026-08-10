"use client";

import { Languages } from "lucide-react";
import { useRouter } from "next/navigation";

import {
  isLocale,
  localeCookie,
  localeCookieMaxAge,
  localeRegistry,
  replacePathLocale,
  type Locale,
} from "@/i18n/config";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface LocaleSelectorProps {
  locale: Locale;
  label: string;
  labels: Record<Locale, string>;
}

function LocaleSelector({ locale, label, labels }: LocaleSelectorProps) {
  const router = useRouter();

  return (
    <Select
      value={locale}
      items={Object.fromEntries(localeRegistry.map((entry) => [entry.id, labels[entry.id]]))}
      onValueChange={(value) => {
        if (!isLocale(value) || value === locale) {
          return;
        }
        const secure = window.location.protocol === "https:" ? "; Secure" : "";
        document.cookie = `${localeCookie}=${encodeURIComponent(value)}; Max-Age=${String(localeCookieMaxAge)}; Path=/; SameSite=Lax${secure}`;
        document.documentElement.lang = value;
        const pathname = replacePathLocale(window.location.pathname, value);
        router.replace(`${pathname}${window.location.search}${window.location.hash}`, {
          scroll: false,
        });
      }}
    >
      <SelectTrigger aria-label={label} size="sm">
        <Languages aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        <SelectGroup>
          <SelectLabel>{label}</SelectLabel>
          {localeRegistry.map((entry) => (
            <SelectItem key={entry.id} value={entry.id}>
              {labels[entry.id]}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

export { LocaleSelector };
export type { LocaleSelectorProps };
