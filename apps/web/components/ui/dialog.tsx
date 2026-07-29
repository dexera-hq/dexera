"use client";

import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type * as React from "react";
import { Button } from "@/components/ui/button";

export const DialogRoot = BaseDialog.Root;

export function DialogTrigger({ children }: { children: React.ReactNode }) {
  return <BaseDialog.Trigger render={<Button variant="primary" />}>{children}</BaseDialog.Trigger>;
}

export function DialogContent({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <BaseDialog.Portal>
      <BaseDialog.Backdrop className="dialog-backdrop" />
      <BaseDialog.Popup className="dialog-popup">
        <BaseDialog.Title className="dialog-title">{title}</BaseDialog.Title>
        <BaseDialog.Description className="dialog-description">
          {description}
        </BaseDialog.Description>
        {children}
        <BaseDialog.Close render={<Button variant="primary" />}>Close</BaseDialog.Close>
      </BaseDialog.Popup>
    </BaseDialog.Portal>
  );
}
