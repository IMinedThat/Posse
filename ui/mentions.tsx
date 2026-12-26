import {
  cloneElement,
  createContext,
  useContext,
  useMemo,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import type { FaceProps } from "./avatar.tsx";
import { finder, typed, type Finder } from "./names.ts";

// A bot as the chat shows it by name.
export type Person = {
  id: string;
  name: string;
  // Its own color, readable on what is behind the text in each appearance.
  style?: CSSProperties;
  face: ReactElement<FaceProps> | null;
};
export type People = {
  bots: Map<string, Person>;
  // Who the names in a message meant when it was written.
  at: (time?: string) => Finder;
  open: (bot: string, source: HTMLElement) => void;
};
// Without this around it, for example in a group, a name is ordinary text.
export const PeopleHere = createContext<People | undefined>(undefined);
// When the message around it was written.
export const Written = createContext<string | undefined>(undefined);

const none = finder(new Map());
export function useFinder(text: string) {
  const people = useContext(PeopleHere);
  const time = useContext(Written);
  const any = text.includes("@");
  return useMemo(
    () => (any && people ? people.at(time) : none),
    [any, people, time],
  );
}

// It stays text that can be selected, wrapped, copied and searched. A real
// button would take it out of all four.
export function Mention({
  bot,
  children,
}: {
  bot: string;
  children: ReactNode;
}) {
  const people = useContext(PeopleHere);
  const who = people?.bots.get(bot);
  if (!people || !who) return <>{children}</>;
  const words = [children].flat().join("");
  const now = words.slice(1).replace(/\s+/g, " ").toLowerCase();
  const show = (source: HTMLElement) => people.open(bot, source);
  return (
    <span
      role="button"
      tabIndex={0}
      className="bot-name"
      aria-label={who.name + ", show profile"}
      title={
        now === who.name.toLowerCase() ? undefined : "Now called " + who.name
      }
      style={who.style}
      onClick={(e) => {
        // The end of a selection isn't a press.
        if (getSelection()?.isCollapsed !== false) show(e.currentTarget);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        show(e.currentTarget);
      }}
    >
      {who.face &&
        cloneElement(who.face, { animated: false, inline: true, signal: "" })}
      <span className="at">@</span>
      {words.slice(1)}
    </span>
  );
}

// Text that is shown as it was typed.
export function Mentions({ text }: { text: string }) {
  const find = useFinder(text);
  if (find === none) return <>{text}</>;
  return (
    <>
      {typed(text, find).map((piece, i) =>
        typeof piece === "string" ? (
          piece
        ) : (
          <Mention key={i} bot={piece.bot}>
            {piece.text}
          </Mention>
        ),
      )}
    </>
  );
}
