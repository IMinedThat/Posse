import type { ReactElement } from "react";
import type { Inactive } from "./bots.tsx";

// Three ways a bot can leave the list. All keep its chat. Only deleting also
// ends links to the outside.
export const putAway = "Paused and deleted bots";
const ways: Record<string, { back: string; about: string }> = {
  paused: { back: "Resume", about: "Paused" },
  archived: { back: "Unarchive", about: "Archived" },
  deleted: { back: "Put back", about: "Deleted" },
};
export const wayBack = (b: Inactive) => ways[b.lifecycle]?.back ?? "Put back";
export function PutAway({
  bots,
  face,
  busy,
  back,
  erase,
}: {
  bots: Inactive[];
  face: (bot: Inactive) => ReactElement;
  busy: boolean;
  back: (bot: Inactive) => void;
  erase: (bot: Inactive) => void;
}) {
  return (
    <>
      <p>
        Each one keeps its chat, files and look. Its schedules stay off until
        you turn them on again.
        {bots.some((b) => b.lifecycle === "deleted") &&
          " Deleted ones also need their phones and incoming addresses linked again."}
      </p>
      {bots.map((b) => (
        <div className="inactive-row" key={b.id}>
          {face(b)}
          <span>
            {b.name}
            <small>{ways[b.lifecycle]?.about ?? b.lifecycle}</small>
          </span>
          <button
            aria-label={wayBack(b) + " " + b.name}
            disabled={busy}
            onClick={() => back(b)}
          >
            {wayBack(b)}
          </button>
          <button
            aria-label={"Erase " + b.name + " forever"}
            disabled={busy}
            onClick={() => erase(b)}
          >
            Erase…
          </button>
        </div>
      ))}
    </>
  );
}

// Nobody is in the list. Bringing someone back comes first when there is
// someone, because that is what the person had.
export function EmptyRoster({
  bots,
  face,
  busy,
  back,
  create,
  all,
}: {
  bots: Inactive[];
  face: (bot: Inactive) => ReactElement;
  busy: boolean;
  back: (bot: Inactive) => void;
  create: () => void;
  // The whole list, when it holds more than fits here.
  all?: () => void;
}) {
  // Paused bots are the likeliest to be wanted back, deleted ones the least.
  const order = ["paused", "archived", "deleted"];
  const likely = [...bots].sort(
    (a, b) => order.indexOf(a.lifecycle) - order.indexOf(b.lifecycle),
  );
  return (
    <>
      <h2>{bots.length ? "No active bots" : "Your bots"}</h2>
      <small>
        {bots.length
          ? "Your chats are safe. Pick up where you left off, or start fresh."
          : "Your first bot becomes your main bot."}
      </small>
      {likely.slice(0, 3).map((b) => (
        <button
          key={b.id}
          className="setting-row"
          disabled={busy}
          onClick={() => back(b)}
        >
          {face(b)}
          <span>{b.name}</span>
          <em>{wayBack(b)}</em>
        </button>
      ))}
      <div className="actions">
        <button className={bots.length ? "" : "white"} onClick={create}>
          Create a bot
        </button>
        {all && <button onClick={all}>See all</button>}
      </div>
    </>
  );
}
