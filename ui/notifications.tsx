import { useEffect, useRef, useState } from "react";
import {
  kindOf,
  native,
  shouldAlert,
  wording,
  type News as Kind,
} from "./alerts.ts";
import { fresh, newsOf, type News } from "./presence.ts";
const supported = "Notification" in window && "serviceWorker" in navigator;
// On the Mac this stays as it was set. A browser asks again in each window.
const shelf = () => (native() ? localStorage : sessionStorage);
const paused = () => Number(shelf().quietUntil) || 0;
// One bot has one notification. A newer one takes its place.
const shown = new Map<string, Kind>();
// A streamed reply can also arrive in the next counts after a chat switch.
const announced = new Map<string, number>();
export async function publish(
  tag: string,
  about?: { bot: string; name: string; event: string; seq?: number | null },
) {
  const kind = about && kindOf(about.event);
  if (about && !kind) return;
  if (about?.seq) {
    if ((announced.get(about.bot) ?? 0) >= about.seq) return;
    announced.set(about.bot, about.seq);
  }
  const mac = native();
  if (mac) {
    if (
      about &&
      kind &&
      shouldAlert({
        on: shelf().alerts === "on",
        pausedUntil: paused(),
        focused: document.hasFocus(),
        muted: false,
      })
    ) {
      shown.set(about.bot, kind);
      await mac
        .invoke("alert", { id: about.bot, text: wording(about.name, kind) })
        .catch(() => {});
    }
    return;
  }
  if (
    !supported ||
    sessionStorage.alerts !== "on" ||
    Number(sessionStorage.quietUntil) > Date.now() ||
    Notification.permission !== "granted" ||
    !document.hidden
  )
    return;
  try {
    const worker = await navigator.serviceWorker.getRegistration();
    await worker?.showNotification("Posse", {
      body: "A task has an update.",
      tag,
    });
  } catch {
    /* The durable inbox remains available. */
  }
}
export function useNews(
  counts: News | undefined,
  streamed: string[],
  muted: string[],
  names: (bot: string) => string | undefined,
) {
  const seen = useRef<Set<string>>(undefined);
  useEffect(() => {
    if (!counts) return;
    const { now, news, closed } = fresh(seen.current, counts, streamed, muted);
    seen.current = now;
    // Nobody has to answer a closed question. Later news stays.
    for (const bot of closed) if (shown.get(bot) === "ask") withdraw(bot);
    for (const tag of news) {
      const { bot, event } = newsOf(tag);
      const name = names(bot);
      const result = counts.ended?.[bot];
      const seq =
        event === "approval"
          ? undefined
          : event === "error"
            ? result?.failure
            : result?.seq;
      void publish(tag, name ? { bot, name, event, seq } : undefined);
    }
  }, [counts]);
}
// A bot that was read has nothing left to announce.
export function withdraw(bot: string) {
  shown.delete(bot);
  void native()
    ?.invoke("quiet", { id: bot })
    .catch(() => {});
}
function MacNotifications() {
  const [on, set] = useState(shelf().alerts === "on"),
    [refused, refuse] = useState(false),
    [until, quiet] = useState(paused);
  async function toggle() {
    if (!on) {
      // macOS asks the person once. After that only System Settings can.
      const answer = await native()!
        .invoke<string>("alerts", { ask: true })
        .catch(() => "off");
      refuse(answer !== "on");
      if (answer !== "on") return;
    }
    shelf().alerts = on ? "off" : "on";
    set(!on);
  }
  return (
    <>
      <button
        type="button"
        className="setting-row"
        role="switch"
        aria-checked={on}
        onClick={() => void toggle()}
      >
        Mac notifications
        <i />
      </button>
      <small>
        When Posse isn’t in front, see which bot replied or needs your answer.
        Messages are never shown, and muted bots stay quiet.
      </small>
      {refused && (
        <small role="alert">
          macOS isn’t letting Posse show notifications. Turn them on in System
          Settings, under Notifications.
        </small>
      )}
      {on && (
        <button
          onClick={() => {
            const deadline = until > Date.now() ? 0 : Date.now() + 3600000;
            shelf().quietUntil = String(deadline);
            quiet(deadline);
          }}
        >
          {until > Date.now()
            ? "Resume · paused until " +
              new Date(until).toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
              })
            : "Pause for an hour"}
        </button>
      )}
    </>
  );
}
export function Notifications() {
  return native() ? <MacNotifications /> : <BrowserNotifications />;
}
function BrowserNotifications() {
  const [until, quiet] = useState(Number(sessionStorage.quietUntil) || 0);
  const [on, set] = useState(sessionStorage.alerts === "on"),
    [error, fail] = useState(false);
  if (!supported) return null;
  async function toggle() {
    try {
      if (!on) {
        if ((await Notification.requestPermission()) !== "granted")
          throw Error();
        await navigator.serviceWorker.register("/notifications.js");
        await navigator.serviceWorker.ready;
      }
      sessionStorage.alerts = on ? "off" : "on";
      set(!on);
      fail(false);
    } catch {
      fail(true);
    }
  }
  return (
    <>
      <button onClick={() => void toggle()}>
        {on ? "Turn off background alerts" : "Enable background alerts"}
      </button>
      {on && (
        <button
          onClick={() => {
            const deadline = until > Date.now() ? 0 : Date.now() + 3600000;
            sessionStorage.quietUntil = String(deadline);
            quiet(deadline);
          }}
        >
          {until > Date.now()
            ? "Resume alerts · paused until " +
              new Date(until).toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
              })
            : "Pause background alerts for an hour"}
        </button>
      )}
      {error && <small>Check notification permissions in this browser.</small>}
    </>
  );
}
