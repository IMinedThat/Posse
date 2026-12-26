import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { LoaderCircle, X } from "lucide-react";
import { useEscape } from "./escape.ts";
import { fileName, type Pointed } from "./point-context.tsx";
import {
  exact,
  icon,
  refusal,
  room,
  secrets,
  still,
  under,
  type Under,
} from "./point-mac.ts";
import { tagged, type Edges } from "./point-place.ts";
import { PointRest, seen } from "./point-rest.tsx";
import {
  held,
  isArea,
  marked,
  nudge,
  picture,
  type Area,
  type Mark,
  type Size,
  type Spot,
} from "./point.ts";

const place = (area: Area) => ({
  left: area.x * 100 + "%",
  top: area.y * 100 + "%",
  width: area.w * 100 + "%",
  height: area.h * 100 + "%",
});
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const icons = new Map<number, Promise<string | null>>();
const iconOf = (app: number) => {
  if (!icons.has(app)) icons.set(app, icon(app));
  return icons.get(app)!;
};
const inside = ({ x, y }: Spot, a: Area) =>
  x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h;

// Point at a thing on the screen and it goes into the message, with its name.
// What lies under the pointer is outlined first, so nobody has to guess what
// they get. Nothing is taken before the press, and nothing is ever sent here.
export function PointPick({
  full,
  edges,
  add,
  ask,
  other,
  refused,
  close,
}: {
  // The message has no room for another picture.
  full?: boolean;
  edges?: Edges;
  add: (file: File, what: Pointed) => void;
  // Asks right here instead.
  ask: () => void;
  other: () => void;
  // Posse's own window shows what to do when macOS gives no picture.
  refused: () => void;
  close: () => void;
}) {
  const view = useRef<HTMLDivElement>(null),
    tag = useRef<HTMLDivElement>(null);
  const [up, rise] = useState(false);
  const [hit, show] = useState<Under>();
  const [mark, look] = useState<string>();
  const [drag, pull] = useState<Area>();
  // Someone who points with the arrow keys sees where they are.
  const [keys, step] = useState<Spot>();
  const [taking, take] = useState(false);
  const [resting, rest] = useState<"" | "mac" | "allow">("");
  const [offer, explain] = useState(false);
  const [note, say] = useState("");
  const [denied, deny] = useState(false);
  // Outlining single things was allowed while someone was away for it.
  const [granted, grant] = useState(false);
  const aim = useRef<Spot>(undefined),
    start = useRef<{ at: Spot; moved: boolean }>(undefined),
    looking = useRef(false),
    turn = useRef(0),
    alive = useRef(true);

  const come = () =>
    void room("screen").then(
      () => {
        if (!alive.current) return;
        rise(true);
        view.current?.focus({ preventScroll: true });
      },
      () => alive.current && close(),
    );
  useEffect(() => {
    alive.current = true;
    come();
    return () => {
      alive.current = false;
      turn.current++;
    };
  }, []);
  // What was outlined and pressed belongs to the screen it was on. On another
  // one, or on this one at another size, it would mark a different thing.
  const forget = useRef(() => {});
  forget.current = () => {
    const interrupted = taking || !!start.current?.moved;
    turn.current++;
    aim.current = start.current = undefined;
    show(undefined);
    step(undefined);
    pull(undefined);
    take(false);
    if (!interrupted) return;
    say("The screen changed. Point again.");
    void room("screen").catch(() => {});
  };
  useEffect(() => {
    if (resting) return;
    let before = innerWidth + "x" + innerHeight;
    const changed = () => {
      const now = innerWidth + "x" + innerHeight;
      if (now === before) return;
      before = now;
      // Coming up from the small bar is no other screen.
      if (up) forget.current();
    };
    window.addEventListener("resize", changed);
    return () => window.removeEventListener("resize", changed);
  }, [up, resting]);
  // Two screens can be the same size. Then only their edges say it moved.
  const known = useRef(edges);
  useEffect(() => {
    if (known.current && known.current !== edges) forget.current();
    known.current = edges;
  }, [edges]);
  useEffect(() => {
    if (resting !== "allow") return;
    let here = true;
    const timer = setInterval(
      () => void exact().then((on) => here && grant(on)),
      1000,
    );
    return () => {
      here = false;
      clearInterval(timer);
    };
  }, [resting]);
  // One question at a time, and always about where the pointer is by now.
  async function search() {
    if (looking.current) return;
    looking.current = true;
    try {
      let asked: Spot | undefined;
      while (alive.current && aim.current && asked !== aim.current) {
        asked = aim.current;
        const mine = turn.current;
        const found = await under(asked).catch(() => null);
        // The answer is about a screen that is no longer here.
        if (turn.current !== mine) continue;
        if (!aim.current || start.current?.moved) break;
        // The pointer is already elsewhere, so this would outline the past.
        if (asked !== aim.current && found && !inside(aim.current, found.area))
          continue;
        show(found ?? undefined);
      }
    } finally {
      looking.current = false;
    }
  }
  // Apps change by themselves, also under a pointer that rests.
  useEffect(() => {
    if (!up || taking || resting) return;
    const timer = setInterval(() => {
      if (!aim.current || start.current) return;
      aim.current = { ...aim.current };
      void search();
    }, 600);
    return () => clearInterval(timer);
  }, [up, taking, resting]);
  useEffect(() => {
    look(undefined);
    if (!hit) return;
    let current = true;
    void iconOf(hit.app).then((found) => current && look(found ?? undefined));
    return () => {
      current = false;
    };
  }, [hit?.app]);

  const size = (): Size => ({
    w: view.current!.clientWidth,
    h: view.current!.clientHeight,
  });
  const spot = (e: PointerEvent): Spot => {
    const { w, h } = size();
    return {
      x: Math.max(0, Math.min(1, e.clientX / w)),
      y: Math.max(0, Math.min(1, e.clientY / h)),
    };
  };
  function drop() {
    start.current = undefined;
    pull(undefined);
    void room("screen").catch(() => {});
  }
  // Taken from one still picture, and only that part of it is kept.
  async function pick(at: Spot, drawn?: Mark) {
    if (taking) return;
    const mine = ++turn.current;
    const current = () => alive.current && turn.current === mine;
    say("");
    deny(false);
    take(true);
    try {
      // Asked again for this very place: the outline can be a moment old.
      const found = await under(at).catch(() => null);
      if (!current()) return;
      const refused = full
        ? "There’s no room for another picture in your message."
        : drawn
          ? ""
          : !found
            ? "Nothing to add here. Drag around it instead."
            : found.secure
              ? "Posse doesn’t take password fields."
              : "";
      if (refused) {
        show(found ?? undefined);
        throw refused;
      }
      if (!drawn) show(found!);
      const area = drawn && isArea(drawn) ? drawn : found!.area;
      await room("still");
      const [address, hidden, sign] = await Promise.all([
        still(),
        secrets(area),
        found ? iconOf(found.app) : null,
      ]);
      const image = new Image();
      image.src = address;
      await image.decode();
      if (!current()) return;
      const file = await picture(image, area, hidden, false);
      if (!current()) return;
      const what: Pointed = {
        app: found?.owner ?? "",
        label: drawn
          ? "Selected area"
          : found!.name || (found!.window ? "" : capital(found!.kind)),
        icon: sign ?? undefined,
      };
      add(
        new File([file], fileName(what, file.type), { type: file.type }),
        what,
      );
    } catch (e) {
      if (!current()) return;
      say(
        typeof e === "string"
          ? e
          : "Couldn’t take a picture of this. Try again.",
      );
      deny(typeof e === "string" && refusal(e));
      take(false);
      pull(undefined);
      void room("screen").catch(() => {});
    }
  }
  useEscape(!resting, close);
  useEscape(!!drag && !taking, drop);
  useEscape(taking, () => {
    turn.current++;
    take(false);
    drop();
  });
  const [spotted, put] = useState<Spot>();
  useLayoutEffect(() => {
    if (!hit || !tag.current || !view.current) return put(undefined);
    const { w, h } = size();
    const { x, y, w: wide, h: high } = hit.area;
    put(
      tagged(
        { x: x * w, y: y * h, w: wide * w, h: high * h },
        { w: tag.current.offsetWidth, h: tag.current.offsetHeight },
        { w, h },
        edges,
      ),
    );
  }, [hit, mark, edges, taking]);

  function away(why: "mac" | "allow") {
    aim.current = undefined;
    show(undefined);
    step(undefined);
    explain(false);
    grant(false);
    rest(why);
    void room("bar").catch(() => {});
  }
  if (resting)
    return (
      <PointRest
        close={close}
        back={() => {
          rest("");
          rise(false);
          say("");
          come();
          if (resting === "allow")
            void exact().then(
              (on) =>
                on ||
                say(
                  "macOS hasn’t turned it on, so Posse outlines whole windows. Drag around anything smaller.",
                ),
            );
        }}
      >
        {resting === "allow"
          ? granted
            ? "That’s on. Point at something."
            : "Turn on Posse under Accessibility first."
          : "Get your screen ready first."}
      </PointRest>
    );
  const label = hit && (hit.name || (hit.window ? "" : capital(hit.kind)));
  return (
    <div
      className="point-chat point-pick"
      data-up={up || undefined}
      data-soft={seen() || undefined}
    >
      <div
        ref={view}
        className="point-aim"
        tabIndex={0}
        role="group"
        aria-roledescription="screen to point at"
        aria-label="Point at something to add it to your message. Arrow keys move, Option makes smaller steps, Return adds."
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button || !e.isPrimary || taking) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { at: spot(e), moved: false };
          step(undefined);
          say("");
          // This screen it is, wherever the pointer goes from here.
          void room("still").catch(() => {});
        }}
        onPointerMove={(e) => {
          if (taking) return;
          const at = spot(e),
            from = start.current;
          if (from) {
            if (!from.moved && held(from.at, at, size())) return;
            from.moved = true;
            show(undefined);
            const area = marked(from.at, at, size());
            pull(isArea(area) ? area : undefined);
            return;
          }
          step(undefined);
          aim.current = at;
          void search();
        }}
        onPointerLeave={() => {
          if (start.current || taking) return;
          aim.current = undefined;
          show(undefined);
        }}
        onPointerUp={(e) => {
          const from = start.current;
          if (!from) return;
          start.current = undefined;
          if (!from.moved) return void pick(from.at);
          const area = marked(from.at, spot(e), size());
          if (!isArea(area)) return drop();
          pull(area);
          void pick(from.at, area);
        }}
        onPointerCancel={drop}
        onKeyDown={(e) => {
          if (taking || start.current || e.metaKey || e.ctrlKey) return;
          if (e.key === "Enter" && !e.repeat && aim.current) {
            e.preventDefault();
            return void pick(aim.current);
          }
          const next = nudge(aim.current, e.key, false, e.altKey, size());
          if (!next) return;
          e.preventDefault();
          aim.current = next;
          step(next);
          void search();
        }}
      >
        {hit && !drag && (
          <i
            className="point-hit"
            data-secure={hit.secure || undefined}
            data-taken={taking || undefined}
            style={place(hit.area)}
          />
        )}
        {drag && (
          <i
            className="point-hit"
            data-taken={taking || undefined}
            // Says it inside where there is no room above.
            data-low={
              drag.y * (view.current?.clientHeight ?? 0) < 60 || undefined
            }
            data-end={
              drag.x * (view.current?.clientWidth ?? 0) >
                (view.current?.clientWidth ?? 0) - 260 || undefined
            }
            style={place(drag)}
          >
            <b>{taking ? "Adding…" : "Only this part · Let go to add"}</b>
          </i>
        )}
        {keys && (
          <i
            className="point-keys"
            style={{ left: keys.x * 100 + "%", top: keys.y * 100 + "%" }}
          />
        )}
      </div>
      {hit && !drag && (
        <div
          ref={tag}
          className="point-tag"
          data-placed={!!spotted}
          style={{
            transform: `translate(${spotted?.x ?? 0}px,${spotted?.y ?? 0}px)`,
          }}
        >
          {mark && <img src={mark} alt="" />}
          <span>
            <b>{hit.owner}</b>
            {hit.secure ? " · Password field" : label && " · " + label}
          </span>
          <small>
            {taking
              ? "Adding…"
              : hit.secure
                ? "Posse doesn’t take these"
                : "Click to add · Esc to cancel"}
          </small>
        </div>
      )}
      <span className="point-said" role="status">
        {hit &&
          !hit.secure &&
          `${hit.owner}${label ? ", " + label : ""}. Return adds it.`}
      </span>
      <div
        className="point-bar"
        data-hidden={!!drag || taking || undefined}
        style={{ bottom: (edges?.bottom ?? 70) + 16 }}
      >
        {offer ? (
          <>
            <p>
              macOS calls this Accessibility. With it, Posse sees the outline
              and name of what’s under the pointer, such as one event or row. It
              doesn’t read what’s typed in fields.
            </p>
            <div className="point-more">
              <button
                type="button"
                className="white"
                onClick={() => {
                  // macOS asks in a window of its own, so the layer makes room.
                  away("allow");
                  void exact(true);
                }}
              >
                Allow in macOS
              </button>
              <button type="button" onClick={() => explain(false)}>
                Not now
              </button>
            </div>
          </>
        ) : (
          <>
            <p role={note ? "alert" : undefined}>
              {note ||
                "Click anything to add it to your message, or drag around it."}
            </p>
            <div className="point-more">
              {denied && (
                <button type="button" className="white" onClick={refused}>
                  See what to do
                </button>
              )}
              <button type="button" onClick={ask}>
                Ask here
              </button>
              <button
                type="button"
                title="Open or move something before you point"
                onClick={() => away("mac")}
              >
                Use my Mac first
              </button>
              <Exact open={() => explain(true)} known={hit?.exact} />
              <button type="button" onClick={other}>
                Use a picture
              </button>
              <button
                type="button"
                aria-label="Stop pointing"
                title="Stop pointing"
                onClick={close}
              >
                <X />
              </button>
            </div>
          </>
        )}
      </div>
      {taking && drag && <LoaderCircle className="point-spin point-wait" />}
    </div>
  );
}
// Only there while macOS doesn't allow it, and it never asks by itself.
function Exact({ open, known }: { open: () => void; known?: boolean }) {
  const [on, set] = useState(true);
  useEffect(() => void exact().then(set), [known]);
  return on ? null : (
    <button
      type="button"
      title="Until then Posse outlines whole windows"
      onClick={open}
    >
      Outline single items
    </button>
  );
}
