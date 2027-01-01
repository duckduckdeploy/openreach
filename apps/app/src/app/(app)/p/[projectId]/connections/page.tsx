"use client";

import { Connections } from "@/components/reach/connections";
import { ProjectPage } from "@/components/reach/project-page";

export default function ConnectionsPage() {
  return <ProjectPage>{(project) => <Connections key={project.id} project={project} />}</ProjectPage>;
}
