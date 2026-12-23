<p align="center">
  <img src="assets/icon.svg" width="88" height="88" alt="">
</p>
<h1 align="center">Posse</h1>
<p align="center">
  <strong>A powerful, open-source personal AI team.</strong><br>
  It runs on your Mac and answers with the ChatGPT or Claude plan you already have.
</p>
<p align="center">
  <a href="#download"><strong>Download for Mac</strong></a> ·
  <a href="docs/images/posse.mp4">Watch the demo</a> ·
  <a href="docs/milestones-23-25.md">Personal setup</a> ·
  <a href="docs/self-hosting.md">Self-hosting</a> ·
  <a href="docs/build-mac.md">Build on Mac</a>
</p>

> **Very early beta.** Expect bugs, and changes that break older versions. Keep a copy of anything you can't lose.

![Posse desktop with a team of bots, a morning briefing in chat, and scheduled routines in the Activity panel. The conversation uses sample data.](docs/images/posse-desktop.png)

## Download

You need a Mac with an Apple chip, macOS 15 or newer, and a ChatGPT or Claude plan. A Claude plan is used through [Claude Code](https://claude.com/claude-code) on your Mac, so install and sign in to that first. Voice calls need macOS 26 or newer.

1. Download [Posse.dmg](https://github.com/IMinedThat/Posse/releases/download/v0.1.0-beta.3/Posse.dmg), open it and drag Posse into Applications.
2. Open Posse. Your Mac says it can't check who made it. Press **Done**.
3. Open **System Settings**, then **Privacy & Security**. Scroll down to the line about Posse and press **Open Anyway**. Your Mac asks once more: press **Open Anyway** again, not the blue **Move to Trash**. It may want your password.
4. Press **Connect ChatGPT or Claude** and say hello.

Steps 2 and 3 happen once. Apple charges a yearly fee to skip them, and this beta doesn't pay it yet. The [source of every release](https://github.com/IMinedThat/Posse) is here for you to read.

After that Posse keeps itself up to date. Every few hours it asks GitHub for a newer version, downloads it in the background and installs it when you quit. It only accepts versions signed with this project’s own key, and it keeps a copy of your chats from before the latest update. You can turn this off in **Settings → About**. Beta 2 can’t do this yet, so install this version over it once.

Posse isn't made or endorsed by Apple, OpenAI or Anthropic. Your messages go to OpenAI or Anthropic under your own account, and count toward your own plan. Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) limit how other apps may use a Claude plan, so read them and decide for yourself. An API key works as well.

Prefer the Terminal? This does all of that in one go:

```sh
curl -fsSL https://raw.githubusercontent.com/IMinedThat/Posse/main/deploy/mac/get.sh | bash
```

To remove Posse, quit it and move it to the Trash. Your chats are in `~/Library/Application Support/Posse`.

## Start with a conversation

> Every weekday at 8, summarize what changed yesterday. Flag anything that needs my approval.

Ask your Chief of Staff once, review the schedule, and confirm. When your plans change, say “Move that to nine except Fridays.” You can also pause the routine in **Activity** without leaving the conversation.

- **Build a team.** Give each bot a name, a role, and a model. Ask one bot to bring in a teammate and follow the work in the same conversation.
- **Teach a task.** Show your bot how you do it, review the steps, and save them in its Library for next time.
- **Connect your tools.** Install a connector from Marketplace for all compatible bots, or choose exactly which bots get access. Sign in separately when a service requires it.
- **Take the controls.** Open a bot’s computer from Activity, watch it work, and take over when you need to.

## What stays in your hands

| You choose | How it works |
| --- | --- |
| Models | Use your ChatGPT or Claude plan, or your own API key. Each bot can use a different model, and you can switch in the middle of a chat. |
| Computers | Run Posse on your Mac or self-host on a private Linux server. Bots can share a computer. Separate screens do not isolate files or logins. |
| Data | Back up and restore your workspace on infrastructure you control. When you use an external model or connector, it receives the data you send through it. |

## Run your own server

On a dedicated Debian 13 server with Git, download Posse, install its dependencies and start your workspace. The first build downloads the runtime and local models.

```sh
git clone https://github.com/IMinedThat/Posse.git
cd Posse
sudo ./posse install --install-deps
sudo ./posse login
```

Already have Docker Engine and Compose v2? Use `./posse install` and `./posse login` with the same Docker operator.

Open [the workspace](http://127.0.0.1:4319) on that machine or through a [private SSH tunnel](docs/self-hosting.md#another-trusted-device). Enter the one-time owner code. No hosting account, subscription or cloud model key is required, because the server includes a small local model. The [self-hosting guide](docs/self-hosting.md) covers larger models, computers, private access, encrypted backups and upgrades. See [candidate notes](docs/source-beta.md) for tested configurations and remaining limits.

## Try Posse

Use a disposable workspace and sample data while testing.

| Goal | Start here |
| --- | --- |
| Explore the interface | With Node.js 22.23 and npm, run `npm ci` and then `npm run dev` for a local demo with sample data. |
| Run on macOS | Follow the [local runtime guide](docs/local-runtime.md) and [personal setup guide](docs/milestones-23-25.md). |
| Run on Linux | Read the [installation and recovery guide](docs/self-hosting.md) before running `./posse up` on a private Docker host. |
| Connect another application | Grant scoped access using the [local API and MCP guide](docs/local-clients.md). |

## Development

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Release checks](docs/release-operations.md)

[Architecture and connectors](docs/architecture.md) · [Mobile companion](docs/mobile.md) · [Build on Mac](docs/build-mac.md)

Run `npm test` for the offline tests and `npm run build` to type-check and build the web client.

The Apache 2.0 license covers original Posse code. Third-party software, models, and brand assets retain their own terms.
