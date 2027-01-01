import { websiteDomain } from "@openreach/shared";
import type { YepApi } from "@openreach/yepapi";
import { storable } from "./text";
import { errorMessage, isFatalForRun } from "./yep";

/** What AI assistants answer when a buyer asks them, whether they name a brand, and which pages they cite. */

export const ENGINES = { chatgpt: { name: "ChatGPT", usd: 0.05 }, gemini: { name: "Gemini", usd: 0.05 }, google: { name: "Google AI Mode", usd: 0.01 } } as const;
export type Engine = keyof typeof ENGINES;
export const ENGINE_IDS = Object.keys(ENGINES) as [Engine, ...Engine[]];

export type Cited = { title: string; url: string; domain: string };
export type AiAnswer = { question: string; engine: Engine; text: string; /** Tracked names in the order the answer first mentions them. */ names: string[]; namesYou: boolean; citesYou: boolean; cited: Cited[] };
export type Brand = { names: string[]; domain: string | null };

// A web request ends after about 100 seconds, so every question is asked at once and a slow one is given up on.
const CALL = { timeoutMs: 75_000, maxRetries: 1 };

/** Markdown as its words: an address in a link is a source, not a mention. */
const words = (markdown: string) => markdown.replaceAll("**", "").replace(/^#{1,6} /gm, "").replace(/!?\[([^\]\n]{0,300})\]\([^)\s]{0,2000}\)/g, "$1").replace(/https?:\/\/[^\s<>()"]{1,2000}/g, "");

/** Where a name first stands on its own, or -1: "Ramp" is not in "trampoline". Scripts written without spaces have no such edges. */
function firstAt(text: string, name: string): number {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.search(new RegExp(`(?<![\\p{Script=Latin}\\p{N}])${escaped}(?![\\p{Script=Latin}\\p{N}])`, "iu"));
}
const names = (text: string, name: string) => firstAt(text, name) >= 0;
const textOf = (value: unknown) => (typeof value === "string" ? value : "");
const sourcesIn = (value: unknown): Source[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : []).map((item: Source) => ({ title: textOf(item.title), url: textOf(item.url) }));
const within = (domain: string, own: string) => domain === own || domain.endsWith(`.${own}`);

type Source = { title?: string | null; url?: string | null };

export function readAnswer(question: string, engine: Engine, raw: string, sources: Source[], brand: Brand, competitors: string[]): AiAnswer {
  const text = storable(words(raw).trim().slice(0, 12_000));
  const cited = new Map<string, Cited>();
  for (const source of sources) {
    const domain = websiteDomain(source.url);
    if (!domain || !/^https?:\/\//i.test(source.url ?? "") || cited.size >= 30) continue;
    cited.set(source.url as string, { title: storable((source.title || domain).slice(0, 200)), url: (source.url as string).slice(0, 1000), domain });
  }
  const own = brand.names.filter((name) => names(text, name));
  const named = [...(own.length ? [{ name: brand.names[0] as string, at: Math.min(...own.map((name) => firstAt(text, name))) }] : []), ...competitors.filter((name) => names(text, name)).map((name) => ({ name, at: firstAt(text, name) }))];
  const list = [...cited.values()];
  return { question, engine, text, names: named.sort((a, b) => a.at - b.at).map(({ name }) => name), namesYou: own.length > 0, citesYou: Boolean(brand.domain && list.some((source) => within(source.domain, brand.domain as string))), cited: list };
}

async function ask(yep: YepApi, engine: Engine, question: string, market: { country: string; language: string; locationCode: number }) {
  if (engine === "google") {
    const { data, costUsd } = await yep.serp.googleAiMode({ query: question, location_code: market.locationCode, language: market.language }, CALL);
    const answer = ((data.results ?? []) as { data?: { markdown?: string; references?: Source[] } | null }[]).find((result) => result.data?.markdown)?.data;
    return { text: textOf(answer?.markdown), sources: sourcesIn(answer?.references), costUsd };
  }
  const { data, costUsd } = await yep.ai[engine]({ keyword: question, location: market.country.toLowerCase(), language: market.language }, CALL);
  return { text: textOf(data.response), sources: sourcesIn(data.references), costUsd };
}

export async function askEngines(yep: YepApi, questions: string[], engines: Engine[], brand: Brand, competitors: string[], market: { country: string; language: string; locationCode: number }) {
  const answers: AiAnswer[] = [];
  const warnings: string[] = [];
  let costUsd = 0;
  let failure: unknown = null;
  const jobs = questions.flatMap((question) => engines.map((engine) => ({ question, engine })));
  const results = await Promise.allSettled(jobs.map(({ question, engine }) => ask(yep, engine, question, market)));
  results.forEach((result, index) => {
    const { question, engine } = jobs[index] as (typeof jobs)[number];
    if (result.status === "rejected") {
      if (!failure || isFatalForRun(result.reason)) failure = result.reason;
      warnings.push(`${ENGINES[engine].name} did not answer “${question}”: ${errorMessage(result.reason)}`);
      return;
    }
    costUsd += result.value.costUsd;
    if (!result.value.text.trim()) warnings.push(`${ENGINES[engine].name} gave no answer to “${question}”.`);
    else answers.push(readAnswer(question, engine, result.value.text, result.value.sources, brand, competitors));
  });
  // What was paid for is kept whatever else failed; with nothing to show, the failure is the answer.
  if (failure && !answers.length) throw failure;

  const tracked = [brand.names[0] as string, ...competitors];
  const sites = new Map<string, { domain: string; answers: number; example: Cited }>();
  for (const answer of answers)
    for (const source of new Map(answer.cited.map((cited) => [cited.domain, cited])).values()) {
      const site = sites.get(source.domain) ?? { domain: source.domain, answers: 0, example: source };
      site.answers += 1;
      sites.set(source.domain, site);
    }
  return {
    costUsd,
    /** An assistant that failed may answer next time; one with nothing to say has answered. */
    incomplete: failure !== null,
    warnings,
    answers,
    /** In how many of the answers each name comes up, and how often it comes first. */
    named: tracked.map((name, index) => ({ name, you: index === 0, answers: answers.filter((answer) => (index === 0 ? answer.namesYou : answer.names.includes(name))).length, first: answers.filter((answer) => answer.names[0] === name).length })).sort((a, b) => b.answers - a.answers),
    citesYou: answers.filter((answer) => answer.citesYou).length,
    /** The pages the assistants read: where being listed would help. */
    sites: [...sites.values()].sort((a, b) => b.answers - a.answers || a.domain.localeCompare(b.domain)).slice(0, 25),
  };
}
