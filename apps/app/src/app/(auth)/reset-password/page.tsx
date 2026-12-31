import { Suspense } from "react";
import { ResetPassword } from "@/components/password-forms";

// The address holds a one-time token: never pass it on as a referrer.
export const metadata = { title: "Set a new password", referrer: "no-referrer" as const };

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPassword />
    </Suspense>
  );
}
