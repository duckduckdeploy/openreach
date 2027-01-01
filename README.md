<p align="center">
  <a href="https://openreach.gg"><img src=".github/assets/banner.svg" alt="OpenReach: the open-source customer and influencer finder" width="100%"></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-22c55e?style=for-the-badge" alt="MIT licence"></a>
  <a href="#-self-host-with-docker"><img src="https://img.shields.io/badge/self--host-Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Self-host with Docker"></a>
  <a href="https://openreach.gg/docs/mcp"><img src="https://img.shields.io/badge/MCP-57%20tools-7c3aed?style=for-the-badge" alt="57 MCP tools"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Node-26%2B-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node 26+">
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/Fastify-000000?style=flat-square&logo=fastify&logoColor=white" alt="Fastify">
  <img src="https://img.shields.io/badge/Postgres-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="Postgres">
  <img src="https://img.shields.io/badge/status-early%20%26%20active-f59e0b?style=flat-square" alt="Status: early and in active development">
</p>

<h3 align="center">
  <a href="https://openreach.gg">Website</a>
  &nbsp;·&nbsp;
  <a href="https://openreach.gg/docs">Docs</a>
  &nbsp;·&nbsp;
  <a href="https://openreach.gg/docs/self-hosting">Self-hosting</a>
  &nbsp;·&nbsp;
  <a href="https://openreach.gg/docs/mcp">Connect an agent</a>
  &nbsp;·&nbsp;
  <a href="https://openreach.gg/tools">Free tools</a>
</h3>

<br>

**OpenReach** is an open-source suite for finding your first customers and the people who can reach them. Find influencers on YouTube, TikTok, Instagram and X, build lead lists of local businesses from Google Maps, hear every time your product is mentioned across Reddit, Hacker News, GitHub, Stack Overflow and review sites, and find people asking for exactly what you sell. Run it on your own machine or server, read every line, and hand it to your AI agent.

No monthly plan: the software is free, and data is paid per lookup, under a monthly limit you set. Finding creators for a niche costs about $0.02, a page of 20 businesses $0.07, a brand-mention check across a dozen communities about $0.36, up to $0.84 when Google has to be asked again.

⭐ **If OpenReach is useful to you, a star helps other people find it.**

> [!NOTE]
> OpenReach is early and in active development. [Issues](https://github.com/duckduckdeploy/openreach/issues) and ideas are very welcome.

## ✨ Why OpenReach

- 🔓 **Open source, all of it.** The app, the API and the agent server are MIT licensed.
- 🏠 **Your server, your data.** One Docker command runs everything. Your creators, leads and conversations stay in your own database.
- 💸 **No surprise bills.** Every call is listed with its cost, and a monthly limit, for your account or a single client's project, stops spending once it is reached.
- 🤖 **Agents on a leash.** 57 MCP tools cover the whole workspace. Every paid tool takes `dry_run` and `max_cost_usd`.
- 🙋 **Finds, never spams.** OpenReach finds and organises. It never posts, comments, DMs or emails anyone for you.
- 🧭 **Clear about its data.** Hacker News, GitHub and Stack Exchange are read through their free official APIs. Reddit, X, YouTube, TikTok, Instagram and Google data comes from [HybridAPI](https://www.hybridapi.com/?ref=openreach), a third-party provider, not from those platforms' own APIs.
- ✋ **Never posts for you.** It finds threads and drafts replies. You edit them and post them as yourself.

## 🧰 What's inside

<table>
  <tr>
    <th width="26%" align="left">Area</th>
    <th align="left">What you get</th>
  </tr>
  <tr>
    <td width="26%">🚀 Simple start</td>
    <td>Enter your website. OpenReach fills in a project from your homepage and suggests three first searches, each with its price</td>
  </tr>
  <tr>
    <td width="26%">🎥 Influencer finder</td>
    <td>Creators on YouTube, TikTok, Instagram and X for any niche, ranked by how often they come up for it. Analyse the ones worth a look: followers, average views, engagement rate, posts per week, last post, emails and links in their bio. Instagram lookalikes. Free filters on everything</td>
  </tr>
  <tr>
    <td width="26%">🗺️ Lead finder</td>
    <td>Businesses on Google Maps for any search and place, with phone, website, rating, reviews and hours. Filter rules with all/any groups: no website, under 20 reviews, rated under 4, a word in the name… Lead searches run many queries across many places, or a grid over a whole city, in the background. Emails from the business's homepage</td>
  </tr>
  <tr>
    <td width="26%">📞 Reasons to call</td>
    <td>Check saved leads for what you can help with: a slow or outdated website, missed calls in the reviews, ads that lead nowhere. Each lead gets plain reasons, a score and a screenshot, and an AI draft of an email, direct message or call script that you edit and send yourself</td>
  </tr>
  <tr>
    <td width="26%">📣 Brand mentions</td>
    <td>Monitors that check 69 communities on a schedule (Reddit, Quora, Hacker News, GitHub, Stack Overflow, X, LinkedIn, Product Hunt, Indie Hackers, G2, Capterra, app stores and more) and list what's new, with sentiment and a replied/ignored status</td>
  </tr>
  <tr>
    <td width="26%">🎯 Customer finder</td>
    <td>People asking for what you sell: “best … for”, “looking for”, “alternative to …” threads, scored 0–100 for buying intent, with an optional AI check that keeps only real requests</td>
  </tr>
  <tr>
    <td width="26%">#️⃣ Subreddit finder</td>
    <td>The subreddits and communities where your topic comes up most, ranked by threads, replies and how recent they are</td>
  </tr>
  <tr>
    <td width="26%">⭐ Google reviews</td>
    <td>New reviews of your business and your competitors, checked on a schedule. See which still need a reply and get one drafted to edit and post yourself</td>
  </tr>
  <tr>
    <td width="26%">📄 Client reports</td>
    <td>A month's results next to the time before, as a private link or a PDF with your name and logo. An email summary tells you what's new</td>
  </tr>
  <tr>
    <td width="26%">👥 People</td>
    <td>Let a colleague work in one project, or a client look at it, without sharing your account or key</td>
  </tr>
  <tr>
    <td width="26%">🔌 Connections</td>
    <td>News in Slack, leads to HubSpot, a live link for Google Sheets or Excel, and signed webhooks for everything else</td>
  </tr>
  <tr>
    <td width="26%">📋 Lists and pipeline</td>
    <td>Saved creators and leads with a status (to contact, contacted, replied, won), notes, tags, contact history, a follow-up list for today, bulk actions and CSV export</td>
  </tr>
</table>

## 🐳 Self-host with Docker

You need [Docker](https://docs.docker.com/get-docker/). On Windows or macOS that's Docker Desktop with at least 4 GB of memory.

```bash
git clone https://github.com/duckduckdeploy/openreach.git openreach
cd openreach
cp .env.example .env
# In .env, set AUTH_SECRET (32+ random characters)
# and ENCRYPTION_KEY (openssl rand -base64 32)
docker compose up -d --build
```

| Service | Address |
|---|---|
| Dashboard | http://localhost:3300 |
| Site and docs | http://localhost:3301 |
| API and MCP | http://localhost:4300 (`/api/*`, `/mcp`) |

One image runs everything: Postgres, the API with its MCP server and background worker, the dashboard and the site. Database migrations run when the API starts.

**On a cloud server with your own domain**, point your domain, `app.` and `api.` at the server, set `OPENREACH_DOMAIN`, `APP_URL`, `WEB_URL`, `PUBLIC_API_URL`, `POSTGRES_PASSWORD` and `CLIENT_IP_HEADER=x-real-ip` in `.env`, then run `docker compose --profile https up -d --build` for automatic HTTPS.

**Optional keys** in `.env` raise the free community APIs' limits: `GITHUB_TOKEN`, `STACKEXCHANGE_KEY`, and `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` (a Reddit app; without it, Reddit is searched through HybridAPI at $0.01 a page).

## 🤖 Connect your AI agent

The MCP server gives agents the whole workspace as 57 tools: find and analyse creators, search Maps, run lead searches, check leads, draft messages, track follow-ups, watch Google reviews, make client reports, monitor mentions, find conversations, and manage the saved lists.

**ChatGPT and Claude (web and desktop):** add a custom connector with the URL `{API_URL}/mcp` and OAuth sign-in. No key needed.

**Claude Code:** install the plugin, which bundles the connection and five skills:

```bash
/plugin install openreach --marketplace duckduckdeploy/openreach
```

Set `OPENREACH_API_KEY` (create one in Settings) and, when self-hosting, `OPENREACH_MCP_URL`.

**Any other MCP client:** add `{API_URL}/mcp` with the header `Authorization: Bearer <key>`.

### 🧩 Skills

| Skill | What it does |
|---|---|
| [`find-influencers`](plugins/openreach/skills/find-influencers/SKILL.md) | Creators who reach your audience, analysed, shortlisted and saved |
| [`find-leads`](plugins/openreach/skills/find-leads/SKILL.md) | Local businesses that fit your pitch, filtered, with emails |
| [`brand-monitor`](plugins/openreach/skills/brand-monitor/SKILL.md) | Where your product is talked about, and the mentions worth a reply |
| [`find-customers`](plugins/openreach/skills/find-customers/SKILL.md) | People asking for what you sell, ranked by intent, with reply drafts |
| [`community-plan`](plugins/openreach/skills/community-plan/SKILL.md) | The communities worth being active in, and a plan to start |

Every skill prices paid steps with `dry_run` first and passes the limit you agree as `max_cost_usd`. None of them posts or sends anything: replies and messages are drafts for you to send.

## 🔎 Data

Social, Maps, search and email data come from [HybridAPI](https://www.hybridapi.com/?ref=openreach) (formerly YepAPI; older keys still work). You add your own key when you set up your account, and each lookup is billed to it. Hacker News, GitHub and Stack Exchange are searched through their free official APIs, and Reddit too when you register an app.

## 🛠️ Development

Requirements: Node 26+, pnpm 10, Postgres 15+ (or `docker compose up -d postgres`).

```bash
pnpm install
pnpm db:migrate
pnpm dev                 # API :4300, dashboard :3300, site :3301, with live reload
pnpm lint
pnpm typecheck
pnpm test
```

The tests need no database, network or API keys. `apps/api/test` runs the real API against an in-memory Postgres (PGlite) with the real migrations and a stand-in for the data provider and the community APIs (`apps/api/src/testing/fake-yepapi.ts`). For local work without a data key, run the stand-in with `pnpm --filter @openreach/api fake-yepapi` and set `HYBRIDAPI_BASE_URL` and `COMMUNITY_API_BASE_URL` to `http://localhost:4399`.

```
apps/api          Fastify API, MCP server, background worker (pg-boss)
apps/app          Dashboard (Next.js)
apps/web          Public site and docs (Next.js)
packages/yepapi   Typed data client with price estimates
packages/shared   Source registry, filter rules, creator and lead models
```

## 🔐 Security

Found a vulnerability? Please report it privately: see [SECURITY.md](SECURITY.md).

- Stored data keys are encrypted at rest with AES-256-GCM (`ENCRYPTION_KEY`) and never returned by the API.
- API keys are stored as SHA-256 hashes and shown once.
- OAuth for MCP clients: dynamic client registration, PKCE (S256), exact redirect URIs, single-use codes, one-hour access tokens, rotating refresh tokens.
- A paid call is not repeated after a server error or a lost connection, since it may already have been billed. The one exception is searching communities through Google: a search that fails, or that ignores the community asked for, is tried in up to two other forms. Prices shown include them.
- In Docker, the app, site and API listen only on the machine itself. The optional Caddy service is the only thing facing the internet.

## 🤝 Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up, which checks to run and what fits the project. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md), and [CHANGELOG.md](CHANGELOG.md) lists what has changed.

## 📄 Licence

[MIT](LICENSE). Use it, change it, host it. The bundled [logos](apps/web/public/brands/LICENSE.md) and [fonts](apps/web/public/fonts/OFL.txt) have their own licences.
