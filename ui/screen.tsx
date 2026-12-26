import { Monitor } from "lucide-react";
import { useEffect, useState } from "react";
import { sizes } from "./bot-list-size.ts";
import { api } from "./bots.tsx";

// Presentation of the last confirmed display state. An empty state means the
// controller has not told us anything about this display yet.
export type ScreenState =
  | ""
  | "care"
  | "stopped"
  | "off"
  | "view"
  | "working"
  | "paused"
  | "busy"
  | "lost";
export type Screen = { enabled: boolean; frame: string; state: ScreenState };
const labels: Record<ScreenState, string> = {
  "": "View screen",
  off: "Open to connect",
  care: "Maintenance",
  stopped: "Desktop off",
  view: "Awake",
  working: "Working",
  paused: "Paused",
  busy: "Controlled in another window",
  lost: "Disconnected",
};
type Preview = {
  value?: string | null;
  mode?: "care" | "off" | "view" | "paused" | "busy" | "manual";
  task?: { id: string };
};
const unknown = { frame: "", state: "" as ScreenState };

// One passive poll per window. It never starts a guest and stops while the
// viewer, another dialog or a background tab makes the thumbnail redundant.
export function useScreen(
  bot: string,
  online: boolean,
  paused: boolean,
  every: number,
): Screen {
  const [local, configure] = useState(false);
  const [shown, set] = useState({ bot, ...unknown });
  const enabled = local && !!bot;
  // The guest belongs to the workspace, so switching bots needs no new check.
  useEffect(() => {
    if (!bot || !online) return;
    let active = true;
    void api("computer", bot, { op: "targets" })
      .then((r: { local: boolean }) => active && configure(!!r.local))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bot, online]);
  useEffect(() => {
    if (!enabled || paused || !online) return;
    const abort = new AbortController();
    let timer = 0;
    async function refresh() {
      timer = 0;
      if (document.hidden) return;
      timer = -1;
      const next = await fetch(
        "/computer?conversation=" + encodeURIComponent(bot),
        {
          method: "POST",
          headers: { authorization: "Bearer " + sessionStorage.workspace },
          body: JSON.stringify({ op: "preview" }),
          signal: abort.signal,
          cache: "no-store",
        },
      )
        .then(async (response) => {
          if (!response.ok) return { frame: "", state: "lost" as const };
          const { value, mode, task }: Preview = await response.json();
          return {
            frame: value ? "data:image/jpeg;base64," + value : "",
            state:
              mode === "care"
                ? ("care" as const)
                : mode === "off"
                  ? ("stopped" as const)
                  : !value
                    ? ("off" as const)
                    : mode === "busy" || mode === "manual"
                      ? ("busy" as const)
                      : mode === "paused"
                        ? ("paused" as const)
                        : task
                          ? ("working" as const)
                          : ("view" as const),
          };
        })
        .catch(() => ({ frame: "", state: "lost" as const }));
      if (abort.signal.aborted) return;
      set({ bot, ...next });
      timer = window.setTimeout(refresh, every);
    }
    const resume = () => {
      if (!document.hidden && !timer) void refresh();
    };
    document.addEventListener("visibilitychange", resume);
    void refresh();
    return () => {
      document.removeEventListener("visibilitychange", resume);
      abort.abort();
      clearTimeout(timer);
    };
  }, [bot, enabled, paused, every, online]);
  return {
    enabled,
    ...(!online
      ? { frame: "", state: "lost" as const }
      : shown.bot === bot
        ? shown
        : unknown),
  };
}

// Docking keeps 420px of chat and gives the screen at least 320px. Anything
// tighter opens over the chat instead. The roster follows desktop.css.
const chatRoom = 420,
  screenRoom = 320;
function fits() {
  const root = document.querySelector("main");
  if (
    innerWidth > 900 &&
    root?.matches("[data-live][data-list-hidden], [data-live][data-rail]")
  )
    return true; // Even with the 88px rail, at least 420px of chat remains.
  const chosen = parseFloat(root?.style.getPropertyValue("--left-width") ?? "");
  const roster = Math.max(
    sizes.min,
    Math.min(chosen || sizes.usual, sizes.max, innerWidth - 596),
  );
  return innerWidth > 900 && innerWidth - roster >= chatRoom + screenRoom;
}
export function useDockRoom() {
  const [room, measure] = useState(fits);
  useEffect(() => {
    const resize = () => measure(fits());
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  return room;
}

export function ScreenToggle({
  name,
  screen,
  open,
  toggle,
}: {
  name: string;
  screen: Screen;
  open: boolean;
  toggle: () => void;
}) {
  const state = labels[screen.state];
  return (
    <button
      className="screen-toggle"
      aria-label={"View " + name + "’s computer"}
      aria-description={state}
      aria-pressed={open}
      data-state={(!open && screen.state) || undefined}
      title={open ? "Close computer" : "Computer · " + state}
      onClick={toggle}
    >
      <Monitor />
    </button>
  );
}

export function ScreenTile({
  name,
  screen,
  previews,
  open,
}: {
  name: string;
  screen: Screen;
  previews: boolean;
  open: () => void;
}) {
  return (
    <button
      className="desktop-tile"
      aria-label={name + "’s screen"}
      aria-description={previews ? labels[screen.state] : "Preview off"}
      data-state={screen.state || undefined}
      onClick={open}
    >
      <Monitor />
      <span>
        Computer
        <small>{previews ? labels[screen.state] : "Preview off"}</small>
      </span>
      <span className="wallpaper">
        {previews && screen.frame && <img src={screen.frame} alt="" />}
      </span>
    </button>
  );
}
