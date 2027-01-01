import Link from 'next/link';
import { Callout, DocTable } from '@/components/doc-blocks';
import { DocArticle } from '@/components/doc-page';
import { getDoc } from '@/content/docs';
import { pageMeta } from '@/lib/metadata';

const slug = 'costs-and-limits';
const doc = getDoc(slug);

export const metadata = pageMeta({ title: doc.seoTitle, description: doc.description, path: `/docs/${slug}` });

export default function CostsPage() {
  return (
    <DocArticle slug={slug}>
      <p>
        OpenReach itself charges nothing. Lookups that fetch data are billed by HybridAPI to your own key at its prices. These are the prices at the time
        of writing; HybridAPI sets them and can change them.
      </p>

      <h2 id="prices">What each call costs</h2>
      <DocTable
        caption="HybridAPI prices"
        head={['Call', 'Price', 'Used by']}
        mono={[1]}
        rows={[
          ['YouTube, TikTok, Instagram or X call', '$0.01', 'Influencer search (two calls a page), creator analysis (two calls)'],
          ['Reddit, X, YouTube, TikTok or news search', '$0.01 per page', 'Mentions, conversations, subreddit finder'],
          ['Reddit or X thread', '$0.02', 'The post and its replies'],
          ['Subreddit check', '$0.03', 'Members, activity and rules'],
          ['ChatGPT or Gemini answer', '$0.05', 'AI answers'],
          ['Google AI Mode answer', '$0.01', 'AI answers'],
          ['Google Maps search', '$0.07 per page of 20', 'Lead finder, lead searches'],
          ['Google search in one community', '$0.03 per 10 results', 'Communities searched through Google (HybridAPI charges more for searches limited to one site)'],
          ['Other Google search', '$0.01 per 10 results', 'Instagram profiles'],
          ['Homepage read', '$0.01', 'Lead emails from a business’s website, website checks'],
          ['Phone speed test', '$0.05', 'Website checks'],
          ['Screenshot', '$0.02', 'Lead checks'],
          ['Google reviews', '$0.01 – $0.02 per 100', 'Lead checks, review watches (the newest 50 each time, $0.01)'],
          ['Google ads lookup', '$0.01', 'Lead checks'],
          ['Search traffic estimate', '$0.02', 'Lead checks'],
          ['AI check', 'from $0.01 per request', 'Scoring up to 25 mentions or conversations'],
          ['Fill in a project from its website', 'from $0.02', 'New project: one homepage read and one AI answer'],
          ['AI draft', 'from $0.01', 'A message to a lead, a reply to a review or a thread (plus $0.01 to read a subreddit’s rules)'],
          ['Hacker News, GitHub, Stack Exchange', 'Free', 'Mentions and conversations, through their official APIs'],
        ]}
      />

      <h2 id="examples">Examples</h2>
      <DocTable
        caption="Example costs"
        head={['Action', 'Cost']}
        mono={[1]}
        rows={[
          ['Search a niche on TikTok, one page', '$0.02'],
          ['Analyse 10 creators', '$0.20 – $0.30'],
          ['60 businesses from Google Maps (3 pages)', '$0.21'],
          ['A lead search: 2 queries × 5 towns, 1 page each', 'up to $0.70'],
          ['A full check of 20 leads: website, screenshot, reviews, ads and search traffic', 'up to $2.60'],
          ['Message drafts for 10 leads', 'from $0.10'],
          ['Watch the reviews of your business and 3 competitors, weekly', 'about $0.17 a month'],
          ['A brand check over 15 communities, 9 of them through Google', '$0.27 – $0.63'],
          ['Subreddit finder, one topic', '$0.04 – $0.15'],
          ['One question to ChatGPT, Gemini and Google AI Mode', '$0.11'],
        ]}
      />
      <p>
        The higher price of a community search is for when Google ignores the community asked for, or fails: the search is then tried in up to two other
        forms.
      </p>

      <h2 id="cache">When results are free</h2>
      <ul>
        <li>Repeating a search with the same input is served from a cache: a day for creators, a week for Google Maps, hours for mentions.</li>
        <li>Filters, saved lists, statuses, notes, client reports, email summaries and exports never call the provider.</li>
        <li>Hacker News, GitHub and Stack Exchange searches are free.</li>
        <li>Price checks (dry runs) are free.</li>
      </ul>

      <h2 id="limits">Spending limits</h2>
      <Callout title="Three controls">
        <ul className="list-[square] space-y-1 pl-5">
          <li>
            <strong>A monthly limit</strong> in Settings and usage. Every paid call checks it first, including lead searches, scheduled monitors and
            agents. A background run that reaches it stops.
          </li>
          <li>
            <strong>A monthly limit for one project</strong>, on its overview page, so one client’s work cannot use up another’s budget. The
            account’s limit still applies.
          </li>
          <li>
            <strong>A ceiling per call</strong>: the API and MCP tools take <code>maxCostUsd</code> / <code>max_cost_usd</code> and refuse a call
            whose worst-case price is higher. With the AI check on, which has no fixed price, the call runs and stops spending at the ceiling.
          </li>
        </ul>
      </Callout>
      <p>
        Settings and usage lists every paid call with its cost, by feature and by day. See <Link href="/pricing">Pricing</Link> for the overview.
      </p>
    </DocArticle>
  );
}
