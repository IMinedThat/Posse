export type PendingMessage = {
  text: string;
  id: string;
  generation: number;
  identityRevision: number;
  created: number;
};
type Feed = Pick<PendingMessage, "generation" | "identityRevision"> & {
  turns: { id: string; prompt: string }[];
};
export function delivery(item: PendingMessage, feed: Feed, now = Date.now()) {
  const accepted = feed.turns.find((t) => t.id === item.id);
  if (accepted) return accepted.prompt === item.text ? "sent" : "conflict";
  if (
    item.generation !== feed.generation ||
    item.identityRevision !== feed.identityRevision ||
    item.created > now ||
    now - item.created > 86400000
  )
    return "conflict";
  return "retry";
}
