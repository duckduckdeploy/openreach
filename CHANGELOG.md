# Changelog

Notable changes to OpenReach. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Confirmation emails for new accounts when a mail server is set (`SMTP_URL`). Existing accounts are not affected.
- Account controls, and a question before a link you opened spends money.
- A security policy, contributing guide, code of conduct, and issue and pull request templates.
- Checks for code style and the Docker setup.

### Changed

- HybridAPI's list of AI models is up to date (139 models).
- YepAPI is now called HybridAPI. Older keys still work.
- Partial results are kept when a run fails part-way, and repeating a run does not charge twice.

### Fixed

- Prices of community searches. HybridAPI raised Google searches limited to one site from $0.01 to $0.03 on December 31, 2026,
  and OpenReach still showed and counted the old price. Estimates, monthly limits and the docs now use the new one, so a
  monthly limit is reached sooner.
- `docker compose up --build` failed because Node 26 images no longer include corepack.
- Findings of a security audit, and packages with known vulnerabilities.
- Share images are drawn only for the site's own page titles.
- Very long junk text no longer slows down sign-in for connected apps or reading search results and profiles.
