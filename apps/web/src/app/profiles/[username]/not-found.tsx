import { EmptyState } from "@/components/arc/empty-state/empty-state";

export default function ProfileNotFound() {
  return (
    <EmptyState title="Profile unavailable" description="This profile is private or unavailable." />
  );
}
