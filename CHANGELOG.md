# Changelog

Notable changes to OpenReach. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Reddit, X, YouTube, TikTok and Google News are searched directly through HybridAPI, $0.01 a page, instead of through Google at $0.03
  or more. Results carry the author, the date and the number of replies. News sites are a new source.
- Read a Reddit or X thread with its replies in OpenReach, and get a reply drafted that follows the subreddit's rules and says who you
  are. You edit it and post it yourself.
- X as a fourth influencer platform: find accounts for a niche, and see their followers, average views, engagement and contacts.
- AI answers: ask ChatGPT, Gemini and Google's AI Mode what a buyer would ask, and see whether they name you or a competitor and which
  pages they cite. $0.11 a question. Also the MCP tool `ai_answers`.
- Lead checks can look up a website's estimated visits from Google search ($0.02 a lead), and say what the site is built with.
- "Can I post here?": a subreddit's members, activity and rules, with the ones about promotion marked.
- The subreddit finder shows members and a description, and finds subreddits named for your topic.
- Three MCP tools: `read_thread`, `check_subreddit` and `draft_reply`.
- Lead checks: website speed on a phone, contact details, a screenshot, what reviews complain about and whether a business runs
  Google ads. Each lead gets plain reasons to contact it and a score from 0 to 100. The price is shown first, and parts checked
  in the last 30 days are not charged again.
- Message drafts for leads: an email, direct message or call script from those reasons, in your tone. You edit and send them.
- Follow-ups: a next contact date and a contact history for leads and creators, and a page with everyone due.
- Five MCP tools: `check_leads`, `get_lead_check`, `draft_messages`, `list_follow_ups` and `log_contact`.
- Start from your website: OpenReach reads the homepage, fills in a new project and suggests three first searches, each with its
  price. Also as the MCP tool `describe_website`.
- People: invite a colleague to work in one project, or a client to look at it. Searches run on the owner's HybridAPI key and limits,
  and the owner can change or end access at any time.
- Connections, per project: news in a Slack channel, a live CSV link for Google Sheets or Excel, leads to HubSpot as companies, and
  signed webhooks for Zapier, Make, n8n or your own code. Also the MCP tool `export_to_hubspot`.
- Client reports: a month's results, compared with the time before, as a private link or a PDF with your name and logo. Reports
  stay private until you turn on their link, and a link you turn off never works again.
- Google reviews: watch your own business and competitors on a schedule, see what is new or needs a reply, and get replies drafted
  for you to edit and post.
- Email summaries, each morning or on Mondays: new mentions, conversations and reviews, and who is due to be contacted.
- A monthly spending limit for a single project, on top of the account's.
- Eight MCP tools for reviews and reports: `list_review_watches`, `watch_reviews`, `check_reviews`, `list_reviews`,
  `set_review_status`, `draft_review_reply`, `create_report` and `list_reports`.
- Confirmation emails for new accounts when a mail server is set (`SMTP_URL`). Existing accounts are not affected.
- Account controls, and a question before a link you opened spends money.
- A security policy, contributing guide, code of conduct, and issue and pull request templates.
- Checks for code style and the Docker setup.

### Changed

- HybridAPI's list of AI models is up to date (139 models).
- YepAPI is now called HybridAPI. Older keys still work.
- Partial results are kept when a run fails part-way, and repeating a run does not charge twice.

### Fixed

- `list_leads` gave agents a business's status on Google Maps in place of its outreach status.
- Prices of community searches. HybridAPI raised Google searches limited to one site from $0.01 to $0.03 on December 31, 2026,
  and OpenReach still showed and counted the old price. Estimates, monthly limits and the docs now use the new one, so a
  monthly limit is reached sooner.
- `docker compose up --build` failed because Node 26 images no longer include corepack.
- Findings of a security audit, and packages with known vulnerabilities.
- Share images are drawn only for the site's own page titles.
- Very long junk text no longer slows down sign-in for connected apps or reading search results and profiles.
