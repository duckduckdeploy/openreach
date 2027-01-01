import { LegalPage } from '@/components/legal-page';
import { pageMeta } from '@/lib/metadata';
import { HYBRIDAPI_URL } from '@/lib/site';

export const metadata = pageMeta({
  title: 'Privacy (draft)',
  description: 'A draft, plain-language outline of how OpenReach expects to handle data. Not yet reviewed.',
  path: '/privacy',
  noIndex: true,
});

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy">
      <p>
        This draft outlines how we expect the hosted version of OpenReach to handle data. Details may change before
        launch.
      </p>

      <h2>What the hosted version stores</h2>
      <ul>
        <li>The account details you give us when you sign up.</li>
        <li>Your HybridAPI key, stored encrypted, so the app can make calls on your behalf.</li>
        <li>
          The work you create in the app: projects, saved creators and leads with your notes and statuses, lead searches,
          monitors and the mentions they find, Google reviews of the businesses you watch, and client reports with the logo you add.
        </li>
        <li>
          A client report can be read without an account only after you turn on its link, by anyone who has that link, until you turn it off. Email
          summaries are sent only if you turn them on.
        </li>
        <li>
          That work includes information people and businesses published themselves: creators&apos; public profiles and
          bios, and businesses&apos; Google Maps listings, and, when you check a lead, short excerpts of its reviews and a screenshot of its homepage. OpenReach stores only what you choose to save or monitor.
        </li>
      </ul>

      <h2>HybridAPI</h2>
      <p>
        Creator, Google Maps and search data comes from HybridAPI. When you run an action, the request is sent to HybridAPI using your key. Your
        billing relationship is with HybridAPI, and their handling of your account and payment data is covered by their
        own policies at{' '}
        <a href={HYBRIDAPI_URL} rel="noopener">
          hybridapi.com
        </a>
        . OpenReach does not process payments.
      </p>

      <h2>People you invite</h2>
      <p>
        When you invite someone to a project, OpenReach stores their email address and, where it can, emails them a link that names your email address. People in
        a project see everything in it. Remove them to end that.
      </p>

      <h2>Tools you connect</h2>
      <p>
        If you connect Slack, a webhook or HubSpot to a project, OpenReach sends them that project&apos;s news or the leads you choose. Their addresses and keys
        are stored encrypted. A live CSV link can be read by anyone who has it, until you remove it.
      </p>

      <h2>Community APIs</h2>
      <p>
        Some searches go to the free official APIs of Hacker News (Algolia), GitHub and Stack Exchange, and, on installs
        that configure it, Reddit. Only the search words are sent; no account data. Searches of Reddit, X, YouTube, TikTok and news, and
        the threads you open, go through HybridAPI. When you ask for a reply draft, the thread and your project’s name, website and description go to an AI model
        through HybridAPI. Questions you ask under AI answers go to ChatGPT, Gemini and Google the same way.
      </p>

      <h2>Self-hosting</h2>
      <p>
        If you self-host OpenReach, the database and everything in it run on infrastructure you control. We do not
        receive that data.
      </p>

      <h2>Still to be written</h2>
      <p>
        The final policy will cover retention, deletion, cookies, sub-processors, your rights and how to contact us.
        Those sections are not written yet.
      </p>
    </LegalPage>
  );
}
