"use client";

import { useParams } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { CanEdit, ErrorNote, Spinner } from "@/components/ui";
import { type Project, useProject } from "@/lib/hooks";

function Load({ children }: { children: (project: Project) => ReactNode }) {
  const { projectId } = useParams<{ projectId: string }>();
  const project = useProject(projectId);
  if (project.isPending) return <Spinner />;
  if (project.error) return <ErrorNote error={project.error} />;
  const { role, sharedBy } = project.data;
  return (
    <CanEdit value={role !== "view"}>
      {role === "view" && (
        <p role="note" className="mb-5 rounded-md border border-line bg-sunken px-3 py-2 text-[13px] text-muted">
          You can look at this project but not change it{sharedBy && `. ${sharedBy} shares it with you`}.
        </p>
      )}
      {children(project.data)}
    </CanEdit>
  );
}

/** A page inside a project: loads the project from the route and hands it to the page. */
export function ProjectPage({ children }: { children: (project: Project) => ReactNode }) {
  return (
    <Suspense fallback={<Spinner />}>
      <Load>{children}</Load>
    </Suspense>
  );
}
