# Contributing to Posse

Development happens on [Posse](https://github.com/IMinedThat/Posse). Start from the latest `main` and open a pull request against it. For the version that matches a download, use its release tag. Use a short-lived branch and keep changes focused on one user workflow. Use fictional names and sample data in screenshots, tests and reports.

## Local checks

With Node.js 22.23 and npm, run `npm ci`, `npm run build` and `npm test`. Run `npm run dev` for the interface demo. For the live controller follow [the runtime setup](docs/local-runtime.md) and run one scenario at a time, for example `node lab/live.mjs --experience`. Live tests share ports and create disposable workspaces. Never point them at your daily workspace.

For changes to permissions or integrations include success, rejection, expiry and restart tests. Keep the existing engine adapter boundary and preserve a working path without cloud accounts. For schema changes include a migration and a recovery drill. Check a narrow viewport and keyboard navigation for UI changes.

Use [the self-hosting guide](docs/self-hosting.md) for private Linux testing. Use `npm run package:mac` for a managed Apple Silicon preview. Keep generated binaries, model weights, secrets and personal logs out of Git. Document third-party sources and license terms. Include a short test report and limitations in the pull request.

For sensitive findings use the [security policy](SECURITY.md). Do not publish a release or change repository visibility as part of a contribution.
