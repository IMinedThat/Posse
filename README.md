<p align="center">
  <img src="assets/icon.svg" width="88" height="88" alt="">
</p>
<h1 align="center">Posse</h1>
<p align="center">
  <strong>Hand off the errand. Keep the last word.</strong><br>
  A small team of open-source bots for your Mac, using the ChatGPT or Claude plan you already have.
</p>
<p align="center">
  <a href="#download"><strong>Download for Mac</strong></a> ·
  <a href="#what-its-good-for">What it’s good for</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="#limits">Limits</a> ·
  <a href="docs/self-hosting.md">Run it on a server</a>
</p>

[![A new bot called Olive says hello. It is asked to find a free hour and email Ana. It checks the calendar, shows the whole email, waits for approval, and then says what it did.](docs/images/posse.gif)](docs/images/posse.mp4)

<p align="center"><sub>The real app with a simulated errand. The bot’s lines are scripted, Ana is fictional and no email was sent. <a href="docs/images/posse.mp4">Watch the sharper video</a>.</sub></p>

> **Very early beta.** Expect bugs, and changes that break older versions. Keep a copy of anything you can't lose.

## What it’s good for

**Finish an errand that crosses two apps.** “Find me a free hour on Tuesday, then email Ana to ask if it works.” Posse reads the calendar, writes the email and shows it to you. It goes out when you press **Send**.

**Get the same summary every morning.** “Every weekday at 8, summarize what changed yesterday.” Check the schedule it proposes and confirm. Later, “move that to nine except Fridays” is enough to change it. A plain “remind me in 20 minutes to check the oven” works too.

**Split a bigger question.** Ask your main bot to have one bot research and another write. You follow both from the same chat, and the answer comes back there.

**Keep jobs apart.** Each bot has its own chat, instructions and app access. The one that plans trips can’t open your mail unless you let it.

## Download

You need a Mac with an Apple chip, macOS 15 or newer, and a ChatGPT or Claude plan. A Claude plan is used through [Claude Code](https://claude.com/claude-code) on your Mac, so install and sign in to that first. Voice calls need macOS 26 or newer.

1. Download [Posse.dmg](https://github.com/IMinedThat/Posse/releases/download/v0.1.0-beta.5/Posse.dmg), open it and drag Posse into Applications.
2. Open Posse. Your Mac says it can't check who made it. Press **Done**.
3. Open **System Settings**, then **Privacy & Security**. Scroll down to the line about Posse and press **Open Anyway**. Your Mac asks once more: press **Open Anyway** again, not the blue **Move to Trash**. It may want your password.
4. Press **Connect ChatGPT or Claude** and sign in. Name your first bot, and it says hello.

Steps 2 and 3 happen once. Apple charges a yearly fee to skip them, and this beta doesn't pay it yet. The [source of every release](https://github.com/IMinedThat/Posse) is here for you to read.

Prefer the Terminal? This does all of that in one go:

```sh
curl -fsSL https://raw.githubusercontent.com/IMinedThat/Posse/main/deploy/mac/get.sh | bash
```

Posse then updates itself. Every few hours it asks GitHub for a newer version, downloads it and installs it when you quit. It only accepts versions signed with this project's own key, and it keeps a copy of your chats from before the latest update. Turn this off in **Settings → About**.

To remove Posse, quit it and move it to the Trash. Your chats are in `~/Library/Application Support/Posse`.

## Connect your apps

Open **Marketplace**, choose an app and sign in. Most apps connect through [Composio](https://composio.dev), a separate service that needs its own account. Every app starts switched off for every bot. For each bot you choose:

| Access                        | What the bot can do                                                             |
| ----------------------------- | ------------------------------------------------------------------------------- |
| No access                     | Nothing. It doesn't know the app is there.                                      |
| Read only                     | Look things up.                                                                 |
| Ask before writes             | Show you each change first, such as a new calendar event, and wait for your OK. |
| Full access to listed actions | Make the changes you ask for without checking each one. Emails still wait.      |

Any bot can write you an email, also without access to your mail. It always comes up on a card in the chat, with **Discard** and **Send**. It waits there for as long as you like, and only you can send it, also with full access or when a schedule wrote it. If no mailbox is connected yet, the card has a button for that.

With full access, Posse still asks when a change seems to come from an email or page it read, and not from you. It can miss such a trick, so give full access only where a mistake is easy to undo.

If a change times out, Posse says it couldn't confirm it and doesn't try again by itself, so you don't end up with two emails.

## Limits

- The Vault is experimental. Use disposable test data only. Real Mac lock and recovery behavior still needs verification.
- Point and Chat can capture private information. Check the selection before sending, especially when macOS Accessibility is off.
- Your messages go to OpenAI or Anthropic under your own account and count toward your plan. What a bot reads in a connected app goes there too.
- Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) limit how other apps may use a Claude plan. Read them and decide for yourself. An API key works as well.
- Schedules run while your Mac is awake and Posse is open. For something always on, use a server.
- The app connections are checked against stand-ins for each service. Not every action has been tried with a real account yet.
- Bots can share a computer screen. Separate screens don't isolate files or logins.
- Schedules repeat by day of the week. Monthly and yearly ones aren't there yet.
- Mac notifications are off until you turn them on in **Settings → Notifications**. They name the bot and never show the message.
- There's no Windows version.

Posse isn't made or endorsed by Apple, OpenAI or Anthropic.

## Run your own server

On a dedicated Debian 13 server with Git:

```sh
git clone https://github.com/IMinedThat/Posse.git
cd Posse
sudo ./posse install --install-deps
sudo ./posse login
```

Already have Docker Engine and Compose v2? Use `./posse install` and `./posse login` with the same Docker operator.

Open [the workspace](http://127.0.0.1:4319) on that machine or through a [private SSH tunnel](docs/self-hosting.md#another-trusted-device), and enter the one-time owner code. The [self-hosting guide](docs/self-hosting.md) covers computers, private access, encrypted backups and upgrades. The [candidate notes](docs/source-beta.md) list tested configurations and what is still missing.

## Development

With Node.js 22.23 and npm, run `npm ci` and then `npm run dev` for a local demo with sample data. `npm test` runs the offline tests and `npm run build` type-checks and builds the web client.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Architecture](docs/architecture.md) · [Build on Mac](docs/build-mac.md) · [Local API and MCP](docs/local-clients.md) · [Phone companion](docs/mobile.md) · [Release checks](docs/release-operations.md)

The Apache 2.0 license covers original Posse code. Third-party software, models, and brand assets retain their own terms.
