# Security policy

Posse is a single-owner preview. Use an isolated machine and sample data for evaluation. Limit access to the owner and trusted devices. Do not expose the database, Docker API, web port or screen socket to the public internet. Use the [private connection guide](docs/self-hosting.md).

Bots and local tools share controller privileges. A separate display, browser profile or connector configuration does not provide a tenant boundary. Treat installed code, executable MCP servers and users with Docker access as trusted. Review remote destinations before authorizing a request. Untrusted files and web content can contain instructions intended to mislead a model.

See the [internal review](docs/security-licensing-review.md) for known dependency risks, deployment limits and verification coverage.

## Updates

The Mac app asks `raw.githubusercontent.com` for a small signed file every few hours, and downloads newer versions from this project’s GitHub releases. Nothing about you or your workspace is sent. The file has to be signed with the Ed25519 key in [publisher.pub](deploy/release/publisher.pub), and the download has to match the size and SHA-256 in it. An older version is never installed. The app itself has no Apple signature, so the first download relies on GitHub and HTTPS. Turn updates off in Settings, under About. A copy you build yourself has no update channel.

## Reporting privately

Use GitHub’s **Security → Report a vulnerability** on this repository. Do not open a public issue or post a proof of concept containing private data. Include a version, affected component, impact and minimal steps using synthetic data. Remove authentication headers, login URLs, screenshots of real conversations and tokens.

If an owner code was exposed, run `./posse revoke` on the correct host. Revoke paired devices separately and rotate compromised provider keys with the provider. If the permanent launcher or the host was exposed, disconnect it and recover to a trusted fresh host. Revoke provider sessions and review schedules and approvals before resuming.
