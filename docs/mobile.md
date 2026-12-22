# Mobile client evaluation

Both paths use the existing scoped pairing and chat endpoints. A pairing code and device token are never equivalent to an owner key. No paired client can take over a desktop. The takeover prototype runs in the owner UI in a phone-sized browser.

| Path | Working prototype | Remaining work |
| --- | --- | --- |
| React UI shared with Tauri | Tap-to-focus, touch text entry, explicit return of control, pause on leaving the screen, private task alerts and companion reconnect. Chromium accepted a synthetic push through the real service worker. | Package and test on mobile WebViews. Validate notifications, permission prompts, lifecycle and secure native storage. |
| Expo / React Native | Separate [companion](../mobile/expo/App.tsx) using the existing pair and companion routes, secure token storage, foreground refresh, opt-in background checks and local alerts. TypeScript passed and Metro exported Android and iOS bundles. | Install on physical devices, validate background execution and add a separate owner authorization for any native takeover. |

Keep the shared React interface for owner controls. Use the Expo build for the next physical-device comparison of chat, lifecycle and notifications. It is too early to choose the production mobile framework. The [Tauri notification plugin](https://v2.tauri.app/plugin/notification/) exposes native notifications. Evaluate remote transport separately. [Expo background scheduling](https://docs.expo.dev/versions/latest/sdk/background-task/) is controlled by the OS, so the requested 15 minutes is a minimum delay. [Expo notifications](https://docs.expo.dev/versions/latest/sdk/notifications/) require an appropriate native build for remote push testing on Android.

## Reproduction

- Run `npm run check-mobile` after the Mac computer setup. The [test](../lab/mobile.mjs) grants notification permission to a disposable browser, delivers a Chromium test push and checks the registered notification. It uses a 390 × 844 touch viewport, a live Linux screen, tap and text input, handback and restart of the controller while a paired browser reconnects.
- In mobile/expo run `npm ci`. Set EXPO_PUBLIC_WORKSPACE to the fixed, trusted HTTPS origin of a private companion proxy without a trailing slash. This is a build-time public configuration value. Never include a key. The proxy must forward only the paired routes to the trusted loopback service, preserve authorization and avoid redirects. Run `npx expo export --platform all` for bundle verification. A build without an origin fails closed when pairing.
- For real devices, build locally with the matching native SDKs. Pair through the private proxy, send one reply, background during a reply, lock and unlock, change networks, reopen and revoke. Confirm no duplicate send, no message contents on the lock screen and no further access after revocation. Test mobile owner screen control separately, including app suspension with an active lease.

The test machine has Command Line Tools without an iOS simulator or an Android SDK. No signed native app, provider token, APNs/FCM delivery or production Web Push subscription was created. Browser background alerts use the live owner event stream and require the page to remain running. The service worker has no credentials, fetch handler or chat cache.

## Checking the iOS build tools

The mobile lock pins `plist` 5.0.1 under `simple-plist`. The latter loads it with CommonJS. Use the same Node 22.23.4 runtime as the desktop build. After changing either dependency, run the property-list round trips in `lab/check-beta.sh` and check a fresh copy of the mobile project with `npm ci`, `npm audit`, `npx expo prebuild --no-install --platform all` and `npx expo export --platform all`. Prebuild writes native projects, so use a disposable directory. On macOS, validate the generated iOS Info.plist with `plutil -lint`. These checks do not exercise device signing or notification delivery.

## Private phone access

Use a trusted private network or VPN with an access rule limited to your devices. The controller stays on loopback. Run the [companion proxy](../deploy/companion.mjs) on the controller host with Node 22 and the repository dependencies installed. Set the following environment variables in the service manager.

| Variable | Value |
| --- | --- |
| `PAI_BIND` | Numeric address of the private VPN interface. Public and wildcard addresses are refused. |
| `PAI_CERT` and `PAI_KEY` | Absolute paths to a TLS certificate chain and private key for the private hostname. The phone must trust the certificate. Keep the key outside the repository. |
| `PAI_LOCAL_PORT` | `4319` for Linux or `4317` for a Mac. |

Run `node deploy/companion.mjs`. The proxy listens on port 8443. Only pairing and bot-specific companion POSTs are forwarded. Browser origins are refused. Never expose a port publicly, disable TLS verification or forward the owner interface. For unattended use supervise this process alongside the VPN and controller.

Use the private HTTPS origin including port 8443 as `EXPO_PUBLIC_WORKSPACE`. Pair in **Settings → Devices**. The five-minute code is single-use. The resulting device grant lasts 30 days. Revoke a lost device in Settings. Disconnecting offline only clears the phone’s local session. Revoke the grant on the host as well.

**File approvals** are off by default. Select the checkbox before creating a new code. Earlier paired devices keep their existing permissions. A permitted phone can inspect the exact text of an eligible pending reply, deny it or save it once to the bot’s Library within five minutes. The host still needs file access enabled. The permission excludes arbitrary file destinations, restricted replies, connector actions, shell commands and desktop control.

**Push notifications** are optional. The existing background polling mode works without Expo push registration. To use push, configure a [native Expo project and platform credentials](https://docs.expo.dev/push-notifications/push-notifications-setup/), set `EXPO_PUBLIC_PROJECT_ID` in the mobile build, and set `PAI_EXPO_PUSH=1` on the controller. If using enhanced push security, inject `PAI_EXPO_ACCESS_TOKEN` into the controller process separately through a private service configuration. The default Compose file only passes the enable flag. Never put this token in the mobile build. Select **Push notifications → Enable** on the paired phone.

The server stores the device push token in the private database and sends a generic message through the [Expo push service](https://docs.expo.dev/push-notifications/sending-notifications/). Prompt text, bot names, approval bodies and workspace credentials stay out of the notification. Opening the app refreshes the authorized feed. The sender coalesces events and claims them before dispatch. A failed delivery may be missed. The current implementation handles immediate unregistered-device errors but does not poll later delivery receipts. Check the feed for authoritative status. Test with a disposable chat and revoke the device after the drill.
