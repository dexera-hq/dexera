import { ArrowRight } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";

import { AuthHeading, AuthShell } from "@/components/auth-shell";

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const verificationFailed = Boolean(searchParams.get("error"));

  return (
    <AuthShell
      statement={
        verificationFailed
          ? "A fresh verification link will get you moving."
          : "Verified access. Sharper context starts here."
      }
      caption={
        verificationFailed
          ? "Expired and invalid links never change your account."
          : "Your email is confirmed and your workspace is ready."
      }
      prompt="Already verified?"
      promptLink="Sign in"
      promptHref="/sign-in"
    >
      <div className="w-full max-w-[420px]">
        <AuthHeading
          eyebrow={verificationFailed ? "VERIFICATION NEEDED" : "EMAIL VERIFIED"}
          title={verificationFailed ? "This link is no longer valid" : "Your account is ready"}
          description={
            verificationFailed
              ? "Sign in to request a new verification email and continue securely."
              : "Continue to Dexera to start working with the signals that matter."
          }
        />
        <Link
          to={verificationFailed ? "/sign-in" : "/"}
          className="mt-8 flex h-14 items-center justify-center gap-2 bg-[#050505] text-[14px] font-semibold text-[#f5f5f2]"
        >
          {verificationFailed ? "Return to sign in" : "Continue to Dexera"}{" "}
          <ArrowRight className="size-4" />
        </Link>
      </div>
    </AuthShell>
  );
}
