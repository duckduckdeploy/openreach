import Link from 'next/link';
import { Callout, DocTable } from '@/components/doc-blocks';
import { DocArticle } from '@/components/doc-page';
import { getDoc } from '@/content/docs';
import { pageMeta } from '@/lib/metadata';

const slug = 'mcp-tools';
const doc = getDoc(slug);

export const metadata = pageMeta({ title: doc.seoTitle, description: doc.description, path: `/docs/${slug}` });

const head = ['Tool', 'What it does', 'Cost'];

export default function McpToolsPage() {
  return (
    <DocArticle slug={slug}>
      <p>
        The MCP server at <code>{'{API_URL}'}/mcp</code> offers 57 tools. Each one calls the same REST route the dashboard uses, with the caller’s
        API key, so validation, prices, caching and limits are identical. Most tools take an optional <code>project_id</code>; leave it out when you
        have one project of your own, and pass it for one shared with you. With no project of your own, paid lookups run on their own in the United States market unless the input names a country.
      </p>
      <Callout title="Every paid tool also takes">
        <ul className="list-[square] space-y-1 pl-5">
          <li>
            <code>dry_run</code>: return the price only and spend nothing.
          </li>
          <li>
            <code>max_cost_usd</code>: refuse the call if its price could be higher.
          </li>
          <li>
            <code>refresh</code> (lookups): skip the cache and pay for fresh data.
          </li>
        </ul>
      </Callout>

      <h2 id="account">Account and projects</h2>
      <DocTable
        caption="Account and project tools"
        head={head}
        mono={[0, 2]}
        rows={[
          ['whoami', 'The signed-in user and whether a HybridAPI key is connected.', 'free'],
          ['get_balance', 'Remaining HybridAPI balance, and this month’s paid calls, spend and limit.', 'free'],
          ['get_usage', 'This month’s spend by feature and day, with the latest calls.', 'free'],
          ['list_projects', 'Projects with website, description, niche words, competitors and market.', 'free'],
          ['describe_website', 'Read a homepage and suggest the project: description, niche words, competitors, first searches. Saves nothing.', 'from $0.02'],
          ['create_project', 'Create a project for a product.', 'free'],
          ['get_project', 'A project and its shared context notes.', 'free'],
          ['update_project', 'Change the description, niche words, competitors, context notes, or who message drafts come from and how they sound.', 'free'],
          ['list_sources', 'Every community searched, its group and whether it goes through a free API or Google.', 'free'],
          ['get_filter_fields', 'The fields and presets for lead and creator filter rules.', 'free'],
        ]}
      />

      <h2 id="lookups">Paid lookups</h2>
      <p>The lookups share their names with the REST lookup routes. Their inputs are in each tool’s schema. Prices are HybridAPI’s at the time of writing.</p>
      <DocTable
        caption="Paid lookup tools"
        head={head}
        mono={[0, 2]}
        rows={[
          ['find_creators', 'Creators on YouTube, TikTok, Instagram or X for a niche, ranked by matching videos, views and audience.', '$0.02 – $0.03 per page'],
          ['analyse_creator', 'One creator’s profile and recent posts: averages, engagement, frequency, contacts.', '$0.02 – $0.03'],
          ['analyse_creators', 'The same for up to 25 creators on one platform.', '$0.02 – $0.03 each'],
          ['similar_creators', 'Instagram’s suggestions of accounts like one you know.', '$0.01'],
          ['find_leads', 'Businesses on Google Maps for a search in a place, up to 3 pages of 20.', '$0.07 per page'],
          ['lead_emails', 'Contact emails for up to 25 businesses with a website, from the homepage.', '$0.01 each'],
          ['brand_mentions', 'Pages in communities that name your brand, with the communities they come from.', '$0.01 direct, from $0.03 through Google'],
          ['find_conversations', 'People asking about a problem, ranked by intent, with the communities they cluster in.', '$0.01 direct, from $0.03 through Google'],
          ['find_subreddits', 'Subreddits ranked by matching threads, replies and recency, with members, plus those named for the topic.', '$0.04 – $0.15 per topic'],
          ['check_subreddit', 'A subreddit’s members, activity and rules, with the rules about promotion marked.', '$0.03'],
          ['read_thread', 'One Reddit or X post with up to 100 replies.', '$0.02'],
          ['ai_answers', 'Whether ChatGPT, Gemini and Google AI Mode name your brand or a competitor when asked what a buyer would ask, and the pages they cite.', '$0.01 – $0.11 per question'],
          ['draft_reply', 'A reply to a thread for you to edit and post yourself. It discloses who you are and respects the subreddit’s rules.', 'from $0.01'],
        ]}
      />

      <h2 id="creators">Saved creators</h2>
      <DocTable
        caption="Creator list tools"
        head={head}
        mono={[0, 2]}
        rows={[
          ['list_creators', 'Saved creators with status, notes, tags and numbers; filter by platform, status, tag or search.', 'free'],
          ['save_creators', 'Save creators from a search or analysis; saving again refreshes numbers and keeps notes.', 'free'],
          ['update_creators', 'Set the status or next contact date of saved creators and add or remove tags.', 'free'],
          ['reanalyse_creators', 'Refresh up to 25 saved creators’ numbers.', '$0.02 – $0.03 each'],
        ]}
      />

      <h2 id="leads">Leads and lead searches</h2>
      <DocTable
        caption="Lead tools"
        head={head}
        mono={[0, 2]}
        rows={[
          ['list_leads', 'Saved leads with status, notes, tags, emails, reasons to contact them and a score; filter by website, status, tag or search.', 'free'],
          ['save_leads', 'Save businesses from find_leads to the lead list.', 'free'],
          ['update_leads', 'Set the status or next contact date of saved leads and add or remove tags.', 'free'],
          ['find_saved_lead_emails', 'Find and store emails for up to 100 saved leads with a website.', '$0.01 each'],
          ['start_lead_search', 'Search Google Maps at scale in the background: queries × places, or a city grid, with filter rules.', '$0.07 per page'],
          ['get_lead_search', 'A lead search’s progress, spend and the places it found.', 'free'],
          ['list_lead_searches', 'The project’s lead searches with status, counts and spend.', 'free'],
          ['cancel_lead_search', 'Stop a running lead search; what it found stays.', 'free'],
        ]}
      />

      <h2 id="outreach">Checks, messages and follow-ups</h2>
      <p>These find what to say and keep track of who said what. None of them sends anything.</p>
      <DocTable
        caption="Outreach tools"
        head={head}
        mono={[0, 2]}
        rows={[
          ['check_leads', 'Check up to 100 saved leads in the background: website and phone speed, screenshot, reviews, Google ads, search traffic.', '$0.01 – $0.13 each'],
          ['get_lead_check', 'A check’s status, leads done, spend and warnings.', 'free'],
          ['draft_messages', 'AI drafts of an email, direct message or call script for up to 10 saved leads.', 'from $0.01 each'],
          ['list_follow_ups', 'Leads and creators whose next contact date has come.', 'free'],
          ['export_to_hubspot', 'Add saved leads to the HubSpot you connected. Companies already there are left alone.', 'free'],
          ['log_contact', 'Record that you contacted someone, and when to get back to them.', 'free'],
        ]}
      />

      <h2 id="reviews">Google reviews and client reports</h2>
      <p>Replies are drafts for you to post. An agent can make a report, but only you, signed in, can turn on its link.</p>
      <DocTable
        caption="Review and report tools"
        head={head}
        mono={[0, 2]}
        rows={[
          ['list_review_watches', 'The businesses whose reviews are watched, with rating, unread count and last check.', 'free'],
          ['watch_reviews', 'Watch a business, yours or a competitor’s, on a schedule, and read its newest 50 reviews.', '$0.01 a check'],
          ['check_reviews', 'Read a business’s newest reviews now, in the background.', '$0.01'],
          ['list_reviews', 'Reviews by business, rating and status, or only your own that still need a reply.', 'free'],
          ['set_review_status', 'Mark reviews read, replied or ignored.', 'free'],
          ['draft_review_reply', 'An AI draft of a public reply to one review of your own business.', 'from $0.01'],
          ['create_report', 'A private client report on a period, from what the project has.', 'free'],
          ['list_reports', 'The project’s reports, and the links of those you shared.', 'free'],
        ]}
      />

      <h2 id="monitors">Monitors and the feed</h2>
      <DocTable
        caption="Monitor tools"
        head={head}
        mono={[0, 2]}
        rows={[
          ['list_monitors', 'Brand and conversation monitors with schedule, price per run and month, counts and the last run.', 'free'],
          ['create_monitor', 'Create a brand or topic monitor; dry_run for the price, run_now to start the first run.', 'free to create'],
          ['update_monitor', 'Change terms, sources, schedule or AI check, or pause it.', 'free'],
          ['run_monitor', 'Run a monitor now, in the background.', 'per run'],
          ['get_monitor_run', 'A run’s status, searches done, pages found and added, spend and warnings.', 'free'],
          ['list_mentions', 'The feed of mentions and conversations, filtered and sorted.', 'free'],
          ['set_mention_status', 'Mark mentions read, replied or ignored.', 'free'],
          ['get_communities', 'Where the project’s mentions and conversations come from, ranked.', 'free'],
        ]}
      />

      <p>
        Set-up instructions for each agent are in <Link href="/docs/mcp">Connect your agent</Link>.
      </p>
    </DocArticle>
  );
}
