"use client";

import { useTranslations } from "next-intl";

import { DetailPanel } from "@/components/patterns/detail-panel";
import { fixture, type FxRow } from "@/components/patterns/fx-explorer-data";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";

interface FxDetailDrawerProps {
  row: FxRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function FxDetailDrawer({ row, open, onOpenChange }: FxDetailDrawerProps) {
  const t = useTranslations("ui.detail");
  const summaries = useTranslations("ui.fixtureSummaries");
  return (
    <Drawer open={open} onOpenChange={onOpenChange} swipeDirection="right">
      <DrawerContent className="w-[min(30rem,92vw)] sm:[--drawer-content-width:30rem]">
        <DrawerHeader className="border-b pb-3">
          <DrawerTitle>{row?.instrument ?? t("fallbackTitle")}</DrawerTitle>
          <DrawerDescription>{t("description")}</DrawerDescription>
        </DrawerHeader>
        {row ? (
          <DetailPanel
            instrument={row.instrument}
            price={row.price}
            changePercent={row.changePercent}
            driver={summaries(`${row.messageKey}.driver`)}
            uncertainty={summaries(`${row.messageKey}.uncertainty`)}
            evidenceCount={row.evidenceCount}
            confidence={row.confidence}
            freshness={row.freshness}
            observedAt={fixture.observed_at}
            sourceId={fixture.source_id}
          />
        ) : null}
        <DrawerFooter className="border-t pt-3">
          <DrawerClose render={<Button variant="outline" />}>{t("close")}</DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

export { FxDetailDrawer };
