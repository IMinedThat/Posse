# Posse roadmap

Posse is an open-source personal assistant you can run on your Mac or [self-host](docs/self-hosting.md). Bring your own AI plan, give each bot a job, and decide what it can do on your behalf.

**Mac comes first.** Our next milestone is a Mac beta you can leave open all day. You should be able to point at a calendar event, ask a bot to draft a follow-up, and review the email before it goes out.

These are priorities, not release dates. For builds you can install today, see [Releases](https://github.com/IMinedThat/Posse/releases).

## Available in the beta

- Connect a ChatGPT or Claude account and [set up your first bot](README.md#download).
- Give different bots access to different apps. Review an email draft before sending it.
- Schedule recurring work and follow a task as one bot hands it to another.

## Now · Make the Mac app reliable

Development builds include changes that may not be in the public download yet. Here’s how we’ll judge whether they’re ready.

| Area | What we want to verify |
| --- | --- |
| Point and Chat | Pick an event or a button in another app, see exactly what will be shared, and return to the same draft. Check multiple displays and denied permissions. |
| Teach a Task | Demonstrate a task on the bot’s computer, recover from a disconnect without losing steps, and rehearse it without making changes. |
| Voice calls | Ask for an email on a call, hang up, and find one editable draft in chat. Sending still needs your approval. |
| Performance | Keep typing and scrolling smooth as long replies arrive. Measure CPU use with several bots working and when the window is idle. |
| Vault | Verify recovery, permission revocation, and automatic locking with macOS Keychain, sleep, and user switching. **Use test credentials only while verification is underway.** |

## Next · Make everyday work easier

- **Better handoffs.** Let a specialist pick up the relevant details, show what it did, and bring the result back to the original conversation without asking you to repeat yourself.
- **More dependable connections.** Test complete workflows across Gmail, Calendar, Drive, Sheets, and GitHub. Make expired connections easy to repair without repeating an action.
- **Easier installation.** Work toward Apple signing and notarization. Test first launch, updates, and recovery on a clean Mac.
- **A current walkthrough.** Show a real task from the first request to the final approval, including where the bot asks for help.

## Later · More ways to use Posse

- **Windows** — bring the core desktop experience to Windows after the Mac workflows are stable.
- **iOS and Android** — test companion apps on physical phones, starting with chat, notifications, and approvals.
- **One assistant** — explore a simpler mode for people who want one conversation and their choice of model.
- **Direct integrations** — explore connecting more apps without requiring a separate connector service.

## Help shape the roadmap

[Suggest a task](https://github.com/IMinedThat/Posse/issues/new?template=request.md) you’d like to hand off. Tell us which apps you use, where you get stuck, and when you’d want Posse to ask first. Fictional examples are welcome.

Keep private data out of public issues. For security concerns, follow the [security policy](SECURITY.md).
