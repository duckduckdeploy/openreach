import Link from 'next/link';
import { Callout, DocTable, Step, Steps } from '@/components/doc-blocks';
import { CodeBlock } from '@/components/code-block';
import { DocArticle } from '@/components/doc-page';
import { getDoc } from '@/content/docs';
import { selfHostClone } from '@/content/snippets';
import { pageMeta } from '@/lib/metadata';

const slug = 'self-hosting';
const doc = getDoc(slug);

export const metadata = pageMeta({ title: doc.seoTitle, description: doc.description, path: `/docs/${slug}` });

const secrets = `cp .env.example .env

# Then open .env and set these two:
AUTH_SECRET=        # any 32+ random characters
ENCRYPTION_KEY=     # the output of: openssl rand -base64 32`;

const secretsGenerate = `# Generate both with Docker if you have no openssl:
docker run --rm alpine sh -c "apk add -q openssl && echo AUTH_SECRET=\\$(openssl rand -hex 32) && echo ENCRYPTION_KEY=\\$(openssl rand -base64 32)"`;

const up = `docker compose up -d --build`;

const serverInstall = `# Ubuntu or Debian: install Docker
curl -fsSL https://get.docker.com | sh

# Get OpenReach
git clone https://github.com/duckduckdeploy/openreach.git openreach
cd openreach
cp .env.example .env`;

const serverEnv = `# .env on a server with the domain example.com
AUTH_SECRET=...
ENCRYPTION_KEY=...
POSTGRES_PASSWORD=...           # a long random password

OPENREACH_DOMAIN=example.com
APP_URL=https://app.example.com
WEB_URL=https://example.com
PUBLIC_API_URL=https://api.example.com
CLIENT_IP_HEADER=x-real-ip       # rate limits count each visitor, not the bundled proxy`;

const serverUp = `docker compose --profile https up -d --build`;

const update = `cd openreach
git pull
docker compose up -d --build        # add --profile https on a server`;

const backup = `# Back up both databases to files: accounts and keys, then project data
docker compose exec -T postgres pg_dump -U openreach openreach | gzip > openreach-$(date +%F).sql.gz
docker compose exec -T postgres pg_dump -U openreach openreach_data | gzip > openreach_data-$(date +%F).sql.gz

# Restore them into an empty install
gunzip -c openreach-2026-10-15.sql.gz | docker compose exec -T postgres psql -U openreach openreach
gunzip -c openreach_data-2026-10-15.sql.gz | docker compose exec -T postgres psql -U openreach openreach_data`;

const fromSource = `pnpm install
docker compose up -d postgres       # or point DATABASE_URL at your own Postgres
pnpm db:migrate
pnpm dev`;

export default function SelfHostingPage() {
  return (
    <DocArticle slug={slug} brands={['docker', 'postgresql', 'github']}>
      <p>
        OpenReach is open source under the MIT licence, and everything this site runs is in the repository: the
        dashboard, the API with its MCP server and background worker, the public site and the database schema. With
        Docker, one command starts all of it.
      </p>
      <DocTable
        caption="Ways to run OpenReach"
        head={['Where', 'Good for', 'You need']}
        rows={[
          ['Your own computer', 'Trying it out, or using it just for yourself', 'Docker Desktop (Windows, macOS) or Docker (Linux)'],
          ['A cloud server', 'Using it from anywhere, with a team, on your own domain', 'A server with 2 CPUs and 4 GB of memory, and a domain'],
          ['From source', 'Changing the code', 'Node.js 26, pnpm 10 and Postgres'],
        ]}
      />

      <h2 id="computer">On your own computer</h2>
      <Steps>
        <Step title="Install Docker">
          <p>
            Install Docker Desktop on Windows or macOS, or Docker Engine on Linux, and start it. Give it at least 4 GB of
            memory: the first build compiles the dashboard and the site.
          </p>
        </Step>
        <Step title="Get the code">
          <CodeBlock label="Terminal" code={selfHostClone} />
        </Step>
        <Step title="Set two secrets">
          <CodeBlock label="Terminal" code={secrets} />
          <p>
            <code>AUTH_SECRET</code> signs sign-in sessions. <code>ENCRYPTION_KEY</code> encrypts the HybridAPI keys you
            store; keep a copy somewhere safe, because they cannot be read without it.
          </p>
          <CodeBlock label="Terminal" code={secretsGenerate} />
        </Step>
        <Step title="Start it">
          <CodeBlock label="Terminal" code={up} />
          <p>
            The first build takes a few minutes. Postgres starts, the database is set up, and then the API, dashboard
            and site come up. Open <code>http://localhost:3300</code>, create your account and follow the setup.
          </p>
        </Step>
      </Steps>
      <DocTable
        caption="Addresses on your computer"
        head={['Address', 'What it is']}
        mono={[0]}
        rows={[
          ['http://localhost:3300', 'The dashboard: where you work'],
          ['http://localhost:3301', 'This site and the docs, served locally'],
          ['http://localhost:4300', 'The API, and the MCP server at /mcp for your AI agent'],
        ]}
      />
      <p>
        These addresses are only reachable from your computer. To stop OpenReach, run <code>docker compose down</code>;
        your data stays in a Docker volume until you remove it with <code>docker compose down -v</code>.
      </p>

      <h2 id="server">On a cloud server, with your own domain</h2>
      <p>
        Any provider that gives you a Linux server works: a virtual server with 2 CPUs, 4 GB of memory and 40 GB of
        disk is enough for one person or a small team, and costs around $10 to $25 a month. Use Ubuntu 24.04 or
        Debian 12.
      </p>
      <Steps>
        <Step title="Point your domain at the server">
          <p>
            Create DNS records for your domain, <code>app.</code> and <code>api.</code> on it (for example{' '}
            <code>example.com</code>, <code>app.example.com</code> and <code>api.example.com</code>), all pointing at
            the server&apos;s IP address. Open ports 22, 80 and 443 in the provider&apos;s firewall, and nothing else.
          </p>
        </Step>
        <Step title="Install Docker and get the code">
          <CodeBlock label="On the server" code={serverInstall} />
        </Step>
        <Step title="Set the secrets and your domain">
          <CodeBlock label=".env" code={serverEnv} />
          <p>
            The public addresses are built into the dashboard and the site, so set them before you start, and rebuild
            if you change them.
          </p>
        </Step>
        <Step title="Start it with HTTPS">
          <CodeBlock label="On the server" code={serverUp} />
          <p>
            The <code>https</code> profile adds Caddy in front, which gets certificates from Let&apos;s Encrypt and
            renews them on its own. The app, site and API listen only on the server itself; Caddy is the only thing
            facing the internet.
          </p>
        </Step>
      </Steps>
      <Callout title="Behind Cloudflare or another proxy">
        <p>
          If a proxy such as Cloudflare sits in front of the server, use its full, strict TLS mode and set{' '}
          <code>CLIENT_IP_HEADER=cf-connecting-ip</code> (or your proxy&apos;s equivalent) in <code>.env</code> instead of <code>x-real-ip</code>, so rate
          limits see each visitor&apos;s real address. Only do this if nothing but the proxy can reach the server; a
          header a visitor could set themselves would let them choose their own address.
        </p>
      </Callout>

      <h2 id="update">Updating</h2>
      <CodeBlock label="Terminal" code={update} />
      <p>Database changes are applied automatically when the API starts. Back up first if your data matters to you.</p>
      <p>
        OpenReach keeps two Postgres databases: <code>openreach</code> for accounts, keys, usage and billing, and{' '}
        <code>openreach_data</code> for projects and everything in them: creators, leads, lead searches, monitors and mentions. The second is created on first start, on
        the same server. To keep it elsewhere, set <code>DATA_DATABASE_URL</code>.
      </p>

      <h2 id="backup">Backups</h2>
      <CodeBlock label="Terminal" code={backup} />
      <p>
        Keep <code>.env</code> with your backups: the database is useless without the same{' '}
        <code>ENCRYPTION_KEY</code>. On a server, run the backup command nightly with cron and copy the files off the
        machine.
      </p>

      <h2 id="settings">Settings</h2>
      <DocTable
        caption="Optional settings in .env"
        head={['Setting', 'What it does']}
        mono={[0]}
        rows={[
          ['SIGN_UP', 'Set to closed so nobody can create an account after the first one, except people the first account invites to a project. Open by default: on a public address, anyone can sign up. To add a person later, open it, let them sign up, and close it again.'],
          ['WEBHOOK_ALLOW_PRIVATE', 'true lets webhooks reach http:// and private addresses, such as an n8n on the same network. Only set it if you trust everyone with an account: they could then reach whatever this server can.'],
          ['SMTP_URL, MAIL_FROM', 'A mail server (smtps://user:password@host:465) and sender. New accounts then confirm their email address before the first sign-in, and password reset links are emailed. Unset: addresses are not checked, and you make a reset link on the server, as below.'],
          ['REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET', 'Search Reddit through its official API, for free, with an app you register at reddit.com/prefs/apps (application-only OAuth). Unset: Reddit is searched through HybridAPI, $0.01 a page.'],
          ['GITHUB_TOKEN', 'A GitHub token with no scopes, for a higher rate limit on GitHub issue search. Works without one.'],
          ['STACKEXCHANGE_KEY', 'A Stack Apps key, which raises the Stack Exchange quota from 300 to 10,000 requests a day.'],
          ['LEAD_SEARCH_MAX_CALLS', 'The most Google Maps calls one lead search may make. 500 by default.'],
          ['LEAD_SEARCH_MAX_ACTIVE_PER_USER', 'How many lead searches one user may run at once. 2 by default.'],
          ['PUBLIC_TOOLS_HYBRIDAPI_KEY', 'Turns on the free tools on your site, paid from this key, with daily and monthly caps (PUBLIC_TOOLS_DAILY_USD, PUBLIC_TOOLS_MONTHLY_USD, PUBLIC_TOOLS_PER_DAY).'],
          ['API_BIND, APP_BIND, WEB_BIND', 'Which address each service listens on. 127.0.0.1 by default, so only this machine can reach them.'],
          ['POSTGRES_PASSWORD', 'The database password. Set a long random one on a server.'],
        ]}
      />
      <p>
        After changing <code>.env</code>, run <code>docker compose up -d</code> again.
      </p>

      <h2 id="accounts">Accounts and passwords</h2>
      <p>
        Without a mail server, this prints a link that sets a new password for an account. It works once, for an hour:
      </p>
      <CodeBlock label="Terminal" code="docker compose exec api node_modules/.bin/tsx scripts/reset-password.ts you@example.com" />
      <p>
        Anyone can delete their own account, with everything in it, under <strong>Settings and usage</strong>.
      </p>

      <h2 id="source">From source, for development</h2>
      <CodeBlock label="Terminal" code={fromSource} />
      <p>
        <code>pnpm dev</code> runs the API on <code>:4300</code>, the dashboard on <code>:3300</code> and the site on{' '}
        <code>:3301</code> with live reload. <code>pnpm typecheck</code> and <code>pnpm test</code> run the checks; the
        tests need no database or network, because they use an in-memory Postgres and a stand-in for the data provider
        and the community APIs.
      </p>

      <h2 id="next">Next</h2>
      <p>
        Connect your AI agent to your own install: your MCP endpoint is <code>{'{API_URL}'}/mcp</code>. See{' '}
        <Link href="/docs/mcp">Connect an agent over MCP</Link>.
      </p>
    </DocArticle>
  );
}
