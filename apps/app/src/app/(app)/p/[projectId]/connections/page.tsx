"use client";

import { Connections } from "@/components/reach/connections";
import { ProjectPage } from "@/components/reach/project-page";

export default function ConnectionsPage() {
  return <ProjectPage>{(project) => (project.role === "owner" ? <Connections key={project.id} project={project} /> : <p className="text-sm text-muted">Only the owner of this project can connect it to other tools.</p>)}</ProjectPage>;
}
