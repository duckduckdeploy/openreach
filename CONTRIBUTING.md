# Contributing to OpenReach

Thank you for helping. Bug reports, ideas and pull requests are all welcome.

- **Found a bug or have an idea?** [Open an issue](https://github.com/duckduckdeploy/openreach/issues/new/choose).
- **Found a security problem?** Report it privately: see [SECURITY.md](SECURITY.md).
- **Planning a large change?** Open an issue first, so we can agree on the approach before you spend time on it.

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Set up

You need Node 26+, pnpm 10 and Postgres 15+ (or Docker, for `docker compose up -d postgres`).

```bash
git clone https://github.com/duckduckdeploy/openreach.git
cd openreach
cp .env.example .env     # set AUTH_SECRET, ENCRYPTION_KEY and DATABASE_URL
pnpm install
pnpm db:migrate
pnpm dev                 # API :4300, dashboard :3300, site :3301
```

With the Postgres from `docker compose`, `DATABASE_URL` is `postgres://openreach:openreach@localhost:5436/openreach`.

You don't need a paid data key. Run the stand-in provider with `pnpm --filter @openreach/api fake-yepapi`, and set
`HYBRIDAPI_BASE_URL` and `COMMUNITY_API_BASE_URL` to `http://localhost:4399` in `.env`.

The [README](README.md#%EF%B8%8F-development) shows what each folder holds.

## Before you open a pull request

```bash
pnpm lint
pnpm typecheck
pnpm test
```

GitHub runs the same checks, builds the apps and starts the Docker setup.

- Keep each pull request to one change, and say why it is needed.
- Add or update a test when behaviour changes. The tests need no database, network or keys.
- Changed a database table? Run `pnpm db:generate` and commit the migration it writes. Never edit a migration that is
  already on `main`.
- Changed something people see? Update the docs in `apps/web/src/app/docs` and add a line to
  [CHANGELOG.md](CHANGELOG.md).
- Never commit keys, `.env` files or data about real people.

## What fits OpenReach

- It finds and organises. It never posts, comments or sends messages for anyone.
- It reads communities through free official APIs where they exist and through HybridAPI otherwise. It has no scraper of its own, and
  the docs say plainly which data comes from where.
- Anything that costs money shows its price first and respects the user's monthly limit.

## Licence

Contributions are released under the project's [MIT licence](LICENSE).
