# Changelog

Notable changes to OpenReach. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Lead checks: website speed on a phone, contact details, a screenshot, what reviews complain about and whether a business runs
  Google ads. Each lead gets plain reasons to contact it and a score from 0 to 100. The price is shown first, and parts checked
  in the last 30 days are not charged again.
- Message drafts for leads: an email, direct message or call script from those reasons, in your tone. You edit and send them.
- Follow-ups: a next contact date and a contact history for leads and creators, and a page with everyone due.
- Five MCP tools: `check_leads`, `get_lead_check`, `draft_messages`, `list_follow_ups` and `log_contact`.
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
