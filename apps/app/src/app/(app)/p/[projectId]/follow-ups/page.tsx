"use client";

import { FollowUps } from "@/components/reach/follow-ups";
import { ProjectPage } from "@/components/reach/project-page";

export default function FollowUpsPage() {
  return <ProjectPage>{(project) => <FollowUps project={project} />}</ProjectPage>;
}
