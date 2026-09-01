import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link, useSearchParams } from "react-router-dom";

import { AuthHeading, AuthShell } from "@/components/auth-shell";
import { m } from "@/lib/i18n";

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const verificationFailed = Boolean(searchParams.get("error"));

  return (
    <AuthShell
      statement={verificationFailed ? m.verify_failure_statement() : m.verify_success_statement()}
      caption={verificationFailed ? m.verify_failure_caption() : m.verify_success_caption()}
      prompt={m.verify_prompt()}
      promptLink={m.register_sign_in()}
      promptHref="/sign-in"
    >
      <div className="w-full max-w-[420px]">
        <AuthHeading
          eyebrow={verificationFailed ? m.verify_needed() : m.verify_complete()}
          title={verificationFailed ? m.verify_failure_title() : m.verify_success_title()}
          description={
            verificationFailed ? m.verify_failure_description() : m.verify_success_description()
          }
        />
        <Link
          to={verificationFailed ? "/sign-in" : "/"}
          className="mt-8 flex h-14 items-center justify-center gap-2 bg-[#050505] text-[14px] font-semibold text-[#f5f5f2]"
        >
          {verificationFailed ? m.verify_return() : m.verify_continue()}{" "}
          <HugeiconsIcon icon={ArrowRight01Icon} className="size-4" />
        </Link>
      </div>
    </AuthShell>
  );
}
