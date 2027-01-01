import Link from 'next/link';
import { Callout, DocTable } from '@/components/doc-blocks';
import { DocArticle } from '@/components/doc-page';
import { getDoc } from '@/content/docs';
import { pageMeta } from '@/lib/metadata';

const slug = 'people';
const doc = getDoc(slug);

export const metadata = pageMeta({ title: doc.seoTitle, description: doc.description, path: `/docs/${slug}` });

export default function PeoplePage() {
  return (
    <DocArticle slug={slug}>
      <p>
        A project is yours alone until you invite someone. Each invitation is for one project: the person never sees your other projects, your HybridAPI key
        or your settings.
      </p>

      <h2 id="invite">Invite someone</h2>
      <ol>
        <li>Open the project and find People on its overview.</li>
        <li>Enter their email address, choose what they may do and press Invite.</li>
        <li>OpenReach emails them a link where the install can send email. You can always copy the link and send it yourself.</li>
      </ol>
      <p>
        The link works once, for 14 days, and only for an account with that address. Inviting the same address again replaces the old link. An install
        without a mail server cannot check addresses, so there anyone who has the link can use it. On an install closed to new accounts, an invitation from
        its first account also lets that address make one.
      </p>

      <h2 id="roles">What they may do</h2>
      <DocTable
        caption="Roles"
        head={['', 'Can work in it', 'Can look at it', 'You, the owner']}
        rows={[
          ['See leads, creators, mentions, reviews and reports', 'Yes', 'Yes', 'Yes'],
          ['See notes, drafts and what runs cost', 'Yes', 'Yes', 'Yes'],
          ['Run searches and checks', 'Yes, on your key', 'No', 'Yes'],
          ['Change and remove what is saved', 'Yes', 'No', 'Yes'],
          ['Change a report that is already shared', 'No', 'No', 'Yes'],
          ['Share reports, connect tools, export to HubSpot', 'No', 'No', 'Yes'],
          ['Invite people, set the limit, delete the project', 'No', 'No', 'Yes'],
        ]}
      />
      <Callout title="Their searches are paid by you">
        <p>
          Someone who works in your project spends from your HybridAPI account. Set a monthly limit for the project first. See{' '}
          <Link href="/docs/costs-and-limits">Costs and limits</Link>.
        </p>
      </Callout>
      <p>
        To show a client results without notes and costs, share a <Link href="/features/client-reports">client report</Link> instead.
      </p>

      <h2 id="end">End access</h2>
      <p>
        Remove a person under People and they lose the project at once. What they added stays, and monitors and review checks they scheduled keep running
        until you stop them. They can also leave by themselves from the project’s overview.
      </p>
      <p>Their own agents, connected with their API key or sign-in, have the same access to your project as they do.</p>
    </DocArticle>
  );
}
