import {
  cloneElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { colorOf, type FaceProps } from "./avatar.tsx";
import { modelOf } from "./bots.tsx";
import { saved, save } from "./chat.tsx";
import { nameColors } from "./contrast.ts";
import { PeopleHere, type People, type Person } from "./mentions.tsx";
import { finder, noted, whoWas, type Names } from "./names.ts";
import type { TeamWork } from "./team.tsx";
import "./people.css";

export function nameStyle(avatar: number, color?: string | null) {
  const own = colorOf(avatar, color);
  const tones = own && nameColors(own);
  return tones
    ? ({
        "--name-light": tones.light,
        "--name-dark": tones.dark,
      } as CSSProperties)
    : undefined;
}
function remembered(): Names {
  try {
    const book = JSON.parse(saved("names") ?? "{}");
    return book && typeof book === "object" ? book : {};
  } catch {
    return {};
  }
}

// Everyone a message can name, for the chat and what is opened from it.
export function PeopleProvider({
  here,
  work: { bots, face },
  children,
}: {
  // The bot whose chat this is.
  here: string;
  work: TeamWork;
  children: ReactNode;
}) {
  const [book, write] = useState(remembered);
  useEffect(() => {
    const next = bots.length ? noted(book, bots, Date.now()) : book;
    if (next === book) return;
    write(next);
    save("names", JSON.stringify(next));
  }, [bots, book]);
  const [shown, show] = useState<{ bot: string; source: HTMLElement }>();
  // A long chat holds many names. They are drawn again only when a bot looks
  // different, not each time the window is.
  const looks = bots.flatMap((b) => {
    const { photo, id, color } = (face(b.id) as ReactElement<FaceProps> | null)
      ?.props ?? { id: 0 };
    return [b.id, b.name, b.created, photo, id, color];
  });
  const last = useRef(looks);
  if (
    last.current.length !== looks.length ||
    looks.some((x, i) => x !== last.current[i])
  )
    last.current = looks;
  const people = useMemo<People>(() => {
    const known = new Map<string, Person>(
      bots.map((b) => {
        const own = face(b.id) as ReactElement<FaceProps> | null;
        return [
          b.id,
          {
            id: b.id,
            name: b.name,
            face: own,
            style: own ? nameStyle(own.props.id, own.props.color) : undefined,
          },
        ];
      }),
    );
    return {
      bots: known,
      at: (time) => finder(whoWas(book, bots, time)),
      open: (bot, source) => show({ bot, source }),
    };
  }, [last.current, book]);
  const bot = shown && bots.find((b) => b.id === shown.bot);
  return (
    <PeopleHere.Provider value={people}>
      {children}
      {bot && (
        <Profile
          key={bot.id}
          bot={bot}
          who={people.bots.get(bot.id)!}
          here={bot.id === here}
          source={shown.source}
          close={() => show(undefined)}
        />
      )}
    </PeopleHere.Provider>
  );
}

// Who a name belongs to, beside it. From here its own chat is one press away.
function Profile({
  bot,
  who,
  here,
  source,
  close,
}: {
  bot: TeamWork["bots"][number];
  who: Person;
  here: boolean;
  source: HTMLElement;
  close: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const host = source.closest("main") ?? document.body;
  useLayoutEffect(() => {
    const node = card.current!;
    node.showPopover();
    function place() {
      const at = source.getBoundingClientRect();
      if (!source.isConnected || at.bottom < 0 || at.top > innerHeight)
        return node.hidePopover();
      node.style.left =
        Math.max(8, Math.min(at.left, innerWidth - node.offsetWidth - 8)) +
        "px";
      const below = at.bottom + 6;
      node.style.top =
        Math.max(
          8,
          below + node.offsetHeight > innerHeight - 8
            ? at.top - node.offsetHeight - 6
            : below,
        ) + "px";
    }
    place();
    (node.querySelector("button") ?? node).focus({ preventScroll: true });
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
    return () => {
      removeEventListener("scroll", place, true);
      removeEventListener("resize", place);
    };
  }, [source]);
  return createPortal(
    <div
      ref={card}
      popover="auto"
      role="group"
      aria-label={bot.name}
      tabIndex={-1}
      className="bot-profile"
      onToggle={(e) => {
        if (e.newState !== "closed" || e.currentTarget.matches(":popover-open"))
          return;
        // The keyboard goes back to the name, unless it is elsewhere already.
        const at = document.activeElement;
        if (at === document.body || e.currentTarget.contains(at))
          source.focus({ preventScroll: true });
        close();
      }}
    >
      <div>
        {who.face &&
          cloneElement(who.face, { animated: false, inline: true, signal: "" })}
        <span>
          <b>{bot.name}</b>
          {bot.role_label && <small>{bot.role_label}</small>}
          <small>{modelOf(bot)}</small>
        </span>
      </div>
      {here ? (
        <small>You’re in this chat.</small>
      ) : (
        <button
          type="button"
          onClick={() => {
            card.current?.hidePopover();
            // The same way in as from a notification.
            dispatchEvent(new CustomEvent("posse-open", { detail: bot.id }));
          }}
        >
          Open chat
        </button>
      )}
    </div>,
    host,
  );
}
