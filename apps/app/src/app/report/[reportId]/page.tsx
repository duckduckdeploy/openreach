"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ShareReport, type SavedReport } from "@/components/reach/reports";
import { ReportPage, type ReportView } from "@/components/report-view";
import { Button, ErrorNote, Spinner } from "@/components/ui";
import { api } from "@/lib/api";

/** A report as the client will see it, with the controls to share it. */
export default function OwnReport() {
  const { reportId } = useParams<{ reportId: string }>();
  const report = useQuery({ queryKey: ["report", reportId], queryFn: () => api<SavedReport & { view: ReportView }>(`/reports/${reportId}`) });
  if (!report.data) {
    return (
      <main className="grid min-h-dvh place-items-center px-6">
        {report.isPending ? (
          <Spinner />
        ) : (
          <div className="space-y-3 text-center">
            <ErrorNote error={report.error} />
            <Link href="/projects" className="text-sm underline underline-offset-2">
              Back to your projects
            </Link>
          </div>
        )}
      </main>
    );
  }
  return (
    <ReportPage
      report={report.data.view}
      logo={`/api/reports/${reportId}/logo`}
      toolbar={
        <>
          <Link href={`/p/${report.data.projectId}/reports`} className="mr-auto inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
            <ArrowLeft className="size-3.5" aria-hidden /> Reports
          </Link>
          {report.data.canShare && <ShareReport report={report.data} />}
          <Button size="sm" onClick={() => window.print()}>
            <Printer className="size-3.5" aria-hidden /> Print or save as PDF
          </Button>
        </>
      }
    />
  );
}
