"use client";

import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";

export default function ProfileError({ reset }: { reset: () => void }) {
  return (
    <EmptyState
      title="Profile unavailable"
      description="The profile could not be loaded. Try again in a moment."
      action={
        <Button variant="secondary" onClick={reset}>
          Retry loading
        </Button>
      }
    />
  );
}
