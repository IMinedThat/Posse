import { useState } from "react";
const supported = "Notification" in window && "serviceWorker" in navigator;
export async function publish(tag: string) {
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
export function Notifications() {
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
