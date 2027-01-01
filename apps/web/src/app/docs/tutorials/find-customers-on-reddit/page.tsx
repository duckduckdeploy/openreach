import Link from 'next/link';
import { Callout, Step, Steps, Ui } from '@/components/doc-blocks';
import { DocArticle } from '@/components/doc-page';
import { getDoc } from '@/content/docs';
import { pageMeta } from '@/lib/metadata';

const slug = 'tutorials/find-customers-on-reddit';
const doc = getDoc(slug);

export const metadata = pageMeta({ title: doc.seoTitle, description: doc.description, path: `/docs/${slug}` });

export default function FindCustomersPage() {
  return (
    <DocArticle slug={slug} brands={['reddit', 'quora', 'ycombinator']}>
      <p>
        You will find people asking for what your product does, pick the subreddits where those questions keep coming up, and set up a monitor so new
        ones reach you. No spam: you answer as yourself.
      </p>

      <h2 id="steps">Find customers step by step</h2>
      <Steps>
        <Step title="Describe the problem, not the product">
          <p>
            Buyers do not search for your product’s name. Write one to three problems the way they would: <em>crm for small business</em>,{' '}
            <em>track freelance invoices</em>. Add your main competitors: people unhappy with them are warm leads.
          </p>
        </Step>
        <Step title="Search">
          <p>
            Open the <Link href="/tools/reddit-lead-generation">customer finder</Link>. OpenReach searches Reddit, Quora, Hacker News, Stack
            Overflow, Indie Hackers and more with request phrasings (“best …”, “looking for …”, “alternative to …”) and ranks the results by intent.
          </p>
          <p>
            Turn on <Ui>AI check</Ui> when your problem is broad: it drops posts that are not real requests and explains the rest in a line.
          </p>
        </Step>
        <Step title="Pick your subreddits">
          <p>
            The <Link href="/tools/subreddit-finder">subreddit finder</Link> ranks subreddits by how often your topic comes up, the replies those
            threads get and how recent they are. <Ui>Can I post here?</Ui> shows each one’s members, activity and rules. Choose two or three to become a
            regular in.
          </p>
        </Step>
        <Step title="Reply the right way">
          <ul>
            <li>
              Read the rules and the pinned posts first: most subreddits limit <Link href="/glossary/self-promotion">self-promotion</Link>.
            </li>
            <li>
              <Ui>Read and reply</Ui> opens a thread with its replies and can draft an answer. Treat the draft as a start: check it, put it in your own
              words and post it yourself.
            </li>
            <li>Answer the question, mention alternatives honestly, and name your product once, saying it is yours.</li>
            <li>Answer questions for a couple of weeks before you ever mention what you sell.</li>
          </ul>
        </Step>
        <Step title="Keep listening">
          <p>
            In your project, open <Ui>Customer conversations</Ui> and create a conversation monitor with the same problems and competitors. New
            threads arrive in the feed, highest intent first.
          </p>
        </Step>
      </Steps>

      <Callout tone="cost" title="What it costs">
        <p>
          Reddit and X are $0.01 per phrasing; other communities, searched through Google, are from $0.03. A search over the default communities is
          about $0.90 to $2, over Reddit alone $0.03. The subreddit finder is $0.04 to $0.15 a topic, a subreddit check $0.03, and reading a thread
          $0.02. A self-hosted install with Reddit API credentials searches Reddit for free.
        </p>
      </Callout>
    </DocArticle>
  );
}
