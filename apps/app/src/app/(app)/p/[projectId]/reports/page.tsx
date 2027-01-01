"use client";

import { ProjectPage } from "@/components/reach/project-page";
import { Reports } from "@/components/reach/reports";

export default function ReportsPage() {
  return <ProjectPage>{(project) => <Reports key={project.id} project={project} />}</ProjectPage>;
}
