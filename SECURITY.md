# Security policy

## Reporting a vulnerability

Please do not open a public issue. Send a
[private report on GitHub](https://github.com/duckduckdeploy/openreach/security/advisories/new) instead. Only the
maintainers can read it.

Include what you found, how to reproduce it, and what someone could do with it. Leave out other people's data and any
real keys. Once a fix is out, we publish an advisory and credit you, unless you would rather not be named.

## What is covered

- The code in this repository: the API and MCP server, the dashboard, the site, the Docker setup and the plugin.
- The hosted version at openreach.gg, `app.openreach.gg` and `api.openreach.gg`.

On the hosted version, test only with accounts you created. Do not run load tests or automated scans against it, and do
not open, change or delete anyone else's data. A [self-hosted copy](README.md#-self-host-with-docker) is the best place
to test.

HybridAPI and the community sites OpenReach reads from are separate services. Report problems in them to their owners.

## Supported versions

Fixes go to the latest code on `main`. Self-hosted copies get them by [updating](https://openreach.gg/docs/self-hosting).
