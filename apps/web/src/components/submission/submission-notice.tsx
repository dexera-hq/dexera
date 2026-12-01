import type { ReactNode } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import type { useSubmission } from "./use-submission";

/** Why a submission did not go through, over its button: a limit's countdown, or the failure. */
export function SubmissionNotice({
  limit,
  problem,
  children,
}: {
  limit: ReturnType<typeof useSubmission>["limit"];
  problem: string | null | undefined;
  /** What recovers from it. */
  children?: ReactNode;
}) {
  return (
    <>
      <CooldownNotice {...limit} />
      {problem && !limit.cooldown && (
        <Alert tone="danger" title={problem}>
          {children}
        </Alert>
      )}
    </>
  );
}
