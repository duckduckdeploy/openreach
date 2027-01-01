"use client";

import { Sparkles } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Note } from "@/components/kit";
import { RunPrompt, ViewStatus } from "@/components/research/lookup-ui";
import { SearchBar, useDraft, useUrlText } from "@/components/research/search-bar";
import { Badge, Card, CardHeader, Input } from "@/components/ui";
import type { Project } from "@/lib/hooks";
import { useLookupQuery } from "@/lib/lookup";
import { OutLink } from "./bits";

const ENGINES = { chatgpt: "ChatGPT", gemini: "Gemini", google: "Google AI Mode" } as const;
type Cited = { title: string; url: string; domain: string };
type Answer = { question: string; engine: keyof typeof ENGINES; text: string; names: string[]; namesYou: boolean; citesYou: boolean; cited: Cited[] };
type Result = { answers: Answer[]; named: { name: string; you: boolean; answers: number; first: number }[]; citesYou: number; sites: { domain: string; answers: number; example: Cited }[]; warnings: string[] };

const list = (value: string, by: RegExp) => [...new Set(value.split(by).map((part) => part.trim()).filter((part) => part.length > 1))];
/** One question per "?" or ";": questions have commas of their own. */
const questionsOf = (value: string) => list(value, /;|(?<=\?)/).filter((question) => question.length > 2).slice(0, 3);

export function AiAnswers({ project }: { project: Project }) {
  const params = useSearchParams();
  const draft = useDraft();
  const [vsText, setVsText] = useUrlText(params.get("vs") ?? "");
  const [nameText, setNameText] = useUrlText(params.get("name") ?? project.name);
  const questions = questionsOf(params.get("q") ?? "");
  const input = (asked: string[], name: string, versus: string) => (asked.length ? { questions: asked, brand: list(name, /,/).slice(0, 5), competitors: list(versus, /,/).slice(0, 8) } : null);
  const lookup = useLookupQuery<Result>(project.id, "ai_answers", input(questions, params.get("name") ?? project.name, params.get("vs") ?? ""));
  const data = lookup.data;
  const total = data?.answers.length ?? 0;
  return (
    <>
      <SearchBar
        value={questions.join(" ; ")}
        onSearch={(q) => draft.search({ q, name: nameText.trim() || null, vs: vsText.trim() || null })}
        price={{ scopeId: project.id, name: "ai_answers", input: (text) => input(questionsOf(text), nameText, vsText) }}
        changed={draft.changed}
        label="Questions a buyer would ask"
        icon={Sparkles}
        placeholder="e.g. best invoicing app for plumbers (up to 3, separated by ;)"
        button="Ask"
        pending={lookup.loading}
        extra={
          <>
            <Input value={nameText} onChange={(event) => setNameText(event.target.value)} placeholder="Your brand" aria-label="Your brand's names" className="h-11 w-full text-[14px] sm:w-40" />
            <Input value={vsText} onChange={(event) => setVsText(event.target.value)} placeholder="Competitors" aria-label="Competitors, comma separated" className="h-11 w-full text-[14px] sm:w-48" />
          </>
        }
      />
      {!questions.length && (
        <RunPrompt title="Do the assistants recommend you?">
          Ask what a buyer would ask, without your name in it: “best {project.keywords?.[0] ?? "crm"} for a small business”. Each question goes to ChatGPT, Gemini and Google's AI Mode. An answer can take a minute.
        </RunPrompt>
      )}
      <ViewStatus lookups={[lookup]} />
      {data && (
        <div className="space-y-6">
          {data.warnings.map((warning) => (
            <Note key={warning} tone="warn">{warning}</Note>
          ))}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Who gets named" description="Assistants answer differently each time, so treat this as a sample." />
              <ul>
                {data.named.map((row) => (
                  <li key={row.name} className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5 text-[14px] last:border-b-0">
                    <span className="min-w-0 truncate font-medium">
                      {row.name} {row.you && <Badge tone="accent">you</Badge>}
                    </span>
                    <span className="shrink-0 text-[13px] text-muted tabular">
                      {row.answers} of {total} {total === 1 ? "answer" : "answers"}
                      {row.first > 0 && `, first in ${row.first}`}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Where the answers come from" description={project.domain ? `${project.domain} is cited in ${data.citesYou} of ${total}. Being mentioned on the others may help.` : "Being mentioned on these sites may help."} />
              {data.sites.length ? (
                <ul className="max-h-72 overflow-y-auto">
                  {data.sites.map((site) => (
                    <li key={site.domain} className="flex items-center justify-between gap-3 border-b border-line px-4 py-2 text-[13px] last:border-b-0">
                      <OutLink href={site.example.url} className="min-w-0 truncate">{site.domain}</OutLink>
                      <span className="shrink-0 text-muted tabular">{site.answers}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 pb-4 text-[13px] text-muted">No pages were cited this time.</p>
              )}
            </Card>
          </div>
          {questions.map((question) => {
            const answers = data.answers.filter((answer) => answer.question === question);
            return answers.length ? (
              <Card key={question}>
                <CardHeader title={question} />
                {answers.map((answer) => (
                  <details key={answer.engine} className="border-t border-line px-4 py-3">
                    <summary className="cursor-pointer text-[14px]">
                      <span className="font-medium">{ENGINES[answer.engine]}</span>{" "}
                      <Badge tone={answer.namesYou ? "pos" : "neutral"}>{answer.namesYou ? "names you" : "does not name you"}</Badge> {answer.citesYou && <Badge tone="pos">cites your site</Badge>}
                      {answer.names.length > 0 && <span className="ml-2 text-[13px] text-muted">In order: {answer.names.join(", ")}</span>}
                    </summary>
                    <p className="mt-3 max-w-3xl text-[14px] break-words whitespace-pre-line">{answer.text}</p>
                    {answer.cited.length > 0 && (
                      <ul className="mt-3 space-y-1 text-[13px]">
                        {answer.cited.map((source) => (
                          <li key={source.url} className="truncate">
                            <OutLink href={source.url}>{source.title}</OutLink> <span className="text-muted">{source.domain}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </details>
                ))}
              </Card>
            ) : null;
          })}
        </div>
      )}
    </>
  );
}
