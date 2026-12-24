import { useEffect, useRef, useState } from "react";
import { kindOf, native, shouldAlert, wording } from "./alerts.ts";
import { fresh, type News } from "./presence.ts";
const supported = "Notification" in window && "serviceWorker" in navigator;
// On the Mac this stays as it was set. A browser asks again in each window.
const shelf = () => (native() ? localStorage : sessionStorage);
const paused = () => Number(shelf().quietUntil) || 0;
// One bot has one notification. A newer one takes its place.
export async function publish(
  tag: string,
  about?: { bot: string; name: string; event: string },
) {
  const mac = native();
  if (mac) {
    if (
      about &&
      shouldAlert({
        on: shelf().alerts === "on",
        pausedUntil: paused(),
        focused: document.hasFocus(),
        muted: false,
      })
    )
      await mac
        .invoke("alert", {
          id: about.bot,
          text: wording(about.name, kindOf(about.event)),
        })
        .catch(() => {});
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
    const { now, news } = fresh(seen.current, counts, streamed, muted);
    seen.current = now;
    for (const tag of news) {
      const bot = tag.replace(/^ok-/, "");
      const name = names(bot);
      void publish(
        tag,
        name
          ? { bot, name, event: tag === bot ? "done" : "approval" }
          : undefined,
      );
    }
  }, [counts]);
}
// A bot that was read has nothing left to announce.
export function withdraw(bot: string) {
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
