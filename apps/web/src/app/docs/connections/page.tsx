import Link from 'next/link';
import { CodeBlock } from '@/components/code-block';
import { Callout, DocTable } from '@/components/doc-blocks';
import { DocArticle } from '@/components/doc-page';
import { getDoc } from '@/content/docs';
import { pageMeta } from '@/lib/metadata';

const slug = 'connections';
const doc = getDoc(slug);

export const metadata = pageMeta({ title: doc.seoTitle, description: doc.description, path: `/docs/${slug}` });

const example = `{
  "id": "5f0c2b9e41d7a86c3b1e9d20",
  "sentAt": "2027-01-04T08:02:11.000Z",
  "event": "reviews",
  "project": { "id": "…", "name": "Acme" },
  "title": "2 new reviews of Acme Plumbing",
  "count": 2,
  "items": [{ "title": "Called three times…", "url": "https://…", "detail": "2 of 5 stars" }],
  "link": "https://app.openreach.gg/p/…/reviews"
}`;

const verify = `import { createHmac, timingSafeEqual } from 'node:crypto';

// body: the raw text of the request, before any JSON parsing
export function fromOpenReach(body, header, signingKey) {
  const [, at, mark] = /^t=(\\d+),v1=([0-9a-f]{64})$/.exec(header) ?? [];
  if (!at || Math.abs(Date.now() / 1000 - at) > 300) return false;
  const expected = createHmac('sha256', signingKey).update(\`\${at}.\${body}\`).digest('hex');
  return timingSafeEqual(Buffer.from(mark), Buffer.from(expected));
}`;

export default function ConnectionsPage() {
  return (
    <DocArticle slug={slug}>
      <p>
        Connections belong to a project, so each client can have its own channel and sheet. Open a project and choose <strong>Connections</strong>. They
        cost nothing, and only you, signed in, can add one: an agent cannot.
      </p>

      <h2 id="slack">Slack</h2>
      <ol>
        <li>
          Open <a href="https://api.slack.com/apps">your Slack apps</a>, create an app from scratch and choose your workspace.
        </li>
        <li>Under Incoming Webhooks, turn them on, add a webhook and pick a channel.</li>
        <li>Paste the webhook URL into OpenReach, choose what the channel should hear about, and send a test.</li>
      </ol>
      <p>A message goes out when a run finds something new: how much, the first five with links, and a link to the rest.</p>

      <h2 id="sheets">Google Sheets and Excel</h2>
      <p>
        Make a link for your leads or creators and paste the formula into the first cell of an empty sheet. It holds the newest 5,000 rows, with status,
        notes and contact details. It is at most a minute old when Google reads it again. In Excel, use Data, From Web.
      </p>
      <Callout title="The link is the key">
        <p>
          Anyone who has it can read the list without signing in, and sharing the sheet shares the formula. Remove the connection to close the link. Text
          that a spreadsheet would run as a formula, including phone numbers that start with a plus, begins with an apostrophe.
        </p>
      </Callout>

      <h2 id="hubspot">HubSpot</h2>
      <ol>
        <li>In HubSpot, open Development, Keys, Service keys, and create a key. You need to be a super admin.</li>
        <li>
          Give it <code>crm.objects.companies.read</code> and <code>crm.objects.companies.write</code>, and nothing else.
        </li>
        <li>Paste it into OpenReach. Then select leads in your lead list and press HubSpot.</li>
      </ol>
      <p>
        Each lead becomes a company with its name, website, phone, address and the reasons to contact it. OpenReach only adds: a company with the same
        website is left exactly as it is, and branches that share a website become one company.
      </p>

      <h2 id="webhooks">Webhooks</h2>
      <p>
        For Zapier, Make, n8n or your own code. OpenReach posts JSON to an https address, tries up to three times if your server fails, and turns the
        webhook off after ten failures in a row. A repeated try carries the same <code>id</code>, so you can skip one you have already handled.
      </p>
      <DocTable
        caption="Events"
        head={['Event', 'When']}
        mono={[0]}
        rows={[
          ['mentions', 'A brand monitor found new mentions.'],
          ['conversations', 'A conversation monitor found people asking for what you sell.'],
          ['reviews', 'A watched business has new Google reviews.'],
          ['lead_search', 'A lead search finished.'],
          ['test', 'You pressed “Send a test”.'],
        ]}
      />
      <CodeBlock label="What arrives" code={example} />
      <p>
        The <code>x-openreach-signature</code> header proves who sent it. Check it with the signing key shown when you add the webhook:
      </p>
      <CodeBlock label="Node.js" code={verify} />
      <p>
        On your own server, webhooks can reach private addresses only if you allow it. See <Link href="/docs/self-hosting">Self-hosting</Link>.
      </p>
    </DocArticle>
  );
}
