type Turn = {
  id: string;
  prompt: string;
  reply?: string;
  model?: string;
  selection?: string;
  anchor: boolean;
  status: string;
  // Why it failed. Absent on an older controller.
  why?: string | null;
};

export type History = { items: Turn[]; after?: string };
type Result = { items: Turn[]; after?: string | null; card?: Turn };

function active(turn?: Turn) {
  return turn?.status === "queued" || turn?.status === "running";
}

// On failure only retry a reply we already know is in progress.
export function sidePollDelay(history: History, failed: boolean) {
  if (!active(history.items.at(-1))) return;
  return failed ? 2000 : 500;
}

export async function refreshSide(
  previous: History,
  read: (after?: string) => Promise<Result>,
): Promise<History> {
  const { after } = previous;
  let result = await read(after);
  // Only keep the prefix while the same reply is in progress. Reconcile
  // earlier turns once before polling ends or a different window advances.
  if (
    result.after != null &&
    (result.after !== after ||
      result.items[0]?.id !== after ||
      (result.card &&
        (!result.card.anchor ||
          !previous.items[0]?.anchor ||
          result.card.id !== previous.items[0].id)) ||
      (previous.items.length > 1 &&
        (result.items.length !== 1 || !active(result.items[0]))))
  ) {
    result = await read();
    if (result.after != null) throw Error("Unexpected side chat cursor");
  }
  const items =
    result.after == null
      ? result.items
      : [...previous.items.slice(0, -1), ...result.items];
  if (result.after != null && result.card) items[0] = result.card;
  const last = items.at(-1);
  // Older controllers send unmarked full reads without a stable tie break.
  return {
    items,
    after: result.after === undefined || last?.anchor ? undefined : last?.id,
  };
}
