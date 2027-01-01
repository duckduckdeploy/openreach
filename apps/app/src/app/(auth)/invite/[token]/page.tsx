import type { Metadata } from "next";
import { InvitePage } from "@/components/invite";

// The address is a key: it goes to no search engine and no other site.
export const metadata: Metadata = { title: "Invitation", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <InvitePage token={(await params).token} />;
}
