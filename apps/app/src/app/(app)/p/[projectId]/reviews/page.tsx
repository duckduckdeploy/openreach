"use client";

import { ProjectPage } from "@/components/reach/project-page";
import { Reviews } from "@/components/reach/reviews";

export default function ReviewsPage() {
  return <ProjectPage>{(project) => <Reviews key={project.id} project={project} />}</ProjectPage>;
}
