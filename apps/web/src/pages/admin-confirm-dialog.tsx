import { Button } from "@/components/beui/button";
import {
  CenterMorphModal,
  CenterMorphModalClose,
  CenterMorphModalContent,
} from "@/components/beui/center-morph-modal";
import { m } from "@/lib/i18n";

export function AdminConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  const descriptionId = "admin-confirm-description";

  return (
    <CenterMorphModal open={open} onOpenChange={onOpenChange}>
      <CenterMorphModalContent
        role="alertdialog"
        ariaLabel={title}
        ariaDescribedBy={descriptionId}
        closeButtonLabel={m.admin_cancel()}
        className="max-w-lg rounded-3xl"
      >
        <div className="space-y-6 p-2">
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
            <p id={descriptionId} className="text-sm leading-relaxed text-muted-foreground">
              {description}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <CenterMorphModalClose>
              <Button type="button" variant="ghost">
                {m.admin_cancel()}
              </Button>
            </CenterMorphModalClose>
            <Button
              type="button"
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      </CenterMorphModalContent>
    </CenterMorphModal>
  );
}
