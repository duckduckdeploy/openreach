"use client";

import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useParams } from "next/navigation";
import { ReportPage, type ReportView } from "@/components/report-view";
import { Button, Spinner } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

/** A client report, for anyone with its link. No account needed. */
export default function SharedReport() {
  const { token } = useParams<{ token: string }>();
  const path = `/shared-reports/${encodeURIComponent(token)}`;
  const report = useQuery({ queryKey: ["shared-report", token], queryFn: () => api<ReportView>(path) });
  if (report.data) {
    return (
      <ReportPage
        report={report.data}
        logo={`/api${path}/logo`}
        toolbar={
          <Button size="sm" onClick={() => window.print()}>
            <Printer className="size-3.5" aria-hidden /> Print or save as PDF
          </Button>
        }
      />
    );
  }
  const gone = report.error instanceof ApiError && report.error.status === 404;
  return (
    <main className="grid min-h-dvh place-items-center px-6 text-center">
      {report.isPending ? (
        <Spinner />
      ) : (
        <div>
          <h1 className="font-display text-lg font-semibold">{gone ? "This report is not available" : "The report could not be loaded"}</h1>
          <p className="mt-1 text-sm text-muted">{gone ? "Its link may have been turned off. Ask whoever sent it for a new one." : "Try again in a moment."}</p>
        </div>
      )}
    </main>
  );
}
