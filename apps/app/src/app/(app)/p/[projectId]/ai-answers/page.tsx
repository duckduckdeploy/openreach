"use client";

import { AiAnswers } from "@/components/reach/ai-answers";
import { ProjectPage } from "@/components/reach/project-page";
import { PageHeader } from "@/components/ui";

export default function AiAnswersPage() {
  return (
    <ProjectPage>
      {(project) => (
        <>
          <PageHeader title="AI answers" description="What ChatGPT, Gemini and Google's AI Mode tell someone looking for what you sell, and the pages they get it from." />
          <AiAnswers project={project} />
        </>
      )}
    </ProjectPage>
  );
}
