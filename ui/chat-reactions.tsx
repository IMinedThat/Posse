import { plain } from "./plain.ts";
import { useMemo, useSyncExternalStore } from "react";
import {
  Heart,
  ThumbsUp,
  Lightbulb,
  Laugh,
  PartyPopper,
  BookmarkCheck,
  X,
} from "lucide-react";

const reactions = [
  ["Like", Heart, "yes"],
  ["Helpful", ThumbsUp, "helpful"],
  ["Inspiring", Lightbulb, "idea"],
  ["Funny", Laugh, "funny"],
  ["Celebrate", PartyPopper, "celebrate"],
  ["Done", BookmarkCheck, "done"],
] as const;
const changed = "posse-reaction";
let version = 0;
function notify() {
  version++;
  window.dispatchEvent(new Event(changed));
}
window.addEventListener("storage", (e) => {
  if (e.key === null || e.key.startsWith("anybot.heart.")) notify();
});
function listen(update: () => void) {
  window.addEventListener(changed, update);

  return () => {
    window.removeEventListener(changed, update);
  };
}
// One local mark per reply. Keep the original key and the value for a heart.
function reaction(message?: string) {
  if (!message) return;
  try {
    const value = localStorage.getItem("anybot.heart." + message);
    return reactions.find(([, , code]) => code === value);
  } catch {
    return;
  }
}
export function useReaction(
  message: string | undefined,
  report: (text: string) => void,
) {
  const active = useSyncExternalStore(listen, () => reaction(message));
  const Mark = active?.[1];
  function choose(action: string) {
    if (!message) return;
    const next = reactions.find(([label]) => label === action);
    if (!next && action !== "Remove reaction") return;
    try {
      const key = "anybot.heart." + message;
      if (next && next !== active) localStorage.setItem(key, next[2]);
      else localStorage.removeItem(key);
      notify();
      report(next && next !== active ? next[0] : "Reaction removed");
    } catch {
      report("Couldn’t save reaction");
    }
  }
  return {
    liked: active?.[2] === "yes",
    items: [
      ...reactions
        .filter((item) => item !== active)
        .map(([label, Icon]) => [label, Icon] as const),
      ...(active ? [["Remove reaction", X] as const] : []),
    ],
    choose,
    mark: Mark && active && (
      <button
        className="kept reaction-mark"
        title={active[0] + " · Remove reaction"}
        aria-label={"Remove reaction: " + active[0]}
        onClick={(e) => {
          e.currentTarget.parentElement
            ?.querySelector<HTMLButtonElement>(".more-reply")
            ?.focus({ preventScroll: true });
          choose("Remove reaction");
        }}
      >
        <Mark />
      </button>
    ),
  };
}

// Only show marks for messages already present in this chat. No reply text
// or copy of the conversation goes into appearance storage.
export function MarkedReplies({
  messages,
  reveal,
}: {
  messages: readonly { id: string; text: string }[];
  reveal: (id: string) => void;
}) {
  const revision = useSyncExternalStore(listen, () => version);
  const marked = useMemo(
    () => messages.map((m) => reaction(m.id)),
    [messages, revision],
  );
  const rows = messages.flatMap((m, i) => {
    const match = marked[i];
    if (!match || !m.text) return [];
    const [label, Icon] = match;
    return [
      <button className="entry" key={m.id} onClick={() => reveal(m.id)}>
        <Icon />
        <span>
          {label}
          <small>{plain(m.text, 80)}</small>
        </span>
      </button>,
    ];
  });
  return rows.length ? (
    <>
      <h5>Your reactions</h5>
      <div className="block">{rows.reverse()}</div>
    </>
  ) : null;
}
