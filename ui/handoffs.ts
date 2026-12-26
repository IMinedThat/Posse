import { useEffect, useMemo, useRef, useState } from "react";
import { repeat } from "./repeat.ts";

// What one bot passed to another for a message of the person. All of it comes
// from Posse's own records and never from what a bot says it did.
const states = [
  "queued",
  "working",
  "replied",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export type Handoff = {
  id: string;
  // The message of the person it belongs to.
  run: string;
  source: string;
  target: string;
  name: string;
  avatar: number;
  color: string | null;
  status: (typeof states)[number];
  created: string;
};
export type Exchanged = {
  id: string;
  from: string;
  text: string;
  created: string;
};
export const going = ({ status }: Handoff) =>
  status === "queued" || status === "working";
export const standing: Record<Handoff["status"], string> = {
  queued: "Waiting to start",
  working: "Working",
  replied: "Replied",
  failed: "Couldn’t finish",
  cancelled: "Stopped",
  interrupted: "Interrupted",
};

const time = (created: string) => Date.parse(created) || 0;
const inOrder = <T extends { created: string }>(items: T[]) =>
  items.toSorted((a, b) => time(a.created) - time(b.created));
const once = <T extends { id: string }>(items: T[]) => [
  ...new Map(items.map((x) => [x.id, x])).values(),
];
function isHandoff(x: Partial<Handoff> | undefined, source: string) {
  return (
    !!x &&
    [x.id, x.run, x.target, x.name, x.created].every(
      (v) => typeof v === "string" && v,
    ) &&
    x.source === source &&
    x.target !== source &&
    states.includes(x.status!)
  );
}
// Posse only gives a chat its own. A record of another chat or message is
// dropped here as well, and a state this window doesn't know isn't guessed at.
export function listed(answer: unknown, source: string, runs: string[]) {
  const items = (answer as { handoffs?: Handoff[] } | null)?.handoffs;
  if (!Array.isArray(items)) throw Error("No handoffs");
  return inOrder(
    once(items.filter((h) => isHandoff(h, source) && runs.includes(h.run))),
  );
}
export function exchanged(answer: unknown, wanted: Handoff) {
  const { handoff, messages } = (answer ?? {}) as {
    handoff?: Handoff;
    messages?: Exchanged[];
  };
  if (
    !isHandoff(handoff, wanted.source) ||
    handoff!.id !== wanted.id ||
    handoff!.target !== wanted.target ||
    handoff!.run !== wanted.run ||
    !Array.isArray(messages)
  )
    throw Error("No such handoff");
  return {
    handoff: handoff!,
    messages: inOrder(
      once(
        messages.filter(
          (m) =>
            typeof m?.id === "string" &&
            typeof m.text === "string" &&
            !!m.text.trim() &&
            [wanted.source, wanted.target].includes(m.from),
        ),
      ),
    ),
  };
}

export class Refused extends Error {
  constructor(readonly status: number) {
    super("Refused");
  }
}
export async function ask(source: string, body: object): Promise<unknown> {
  const r = await fetch(
    "/automation?conversation=" + encodeURIComponent(source),
    {
      method: "POST",
      headers: {
        "X-Posse-Protocol": "3",
        authorization: "Bearer " + sessionStorage.workspace,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!r.ok) throw new Refused(r.status);
  return r.json();
}

// As many messages as a chat opens with.
export const most = 60;
const none: Handoff[] = [];
// The handoffs of the messages that are shown. A message is asked about once,
// and again when something happened to it. Only one that still waits for a bot
// is looked at every few seconds, and only while the window can be seen.
export function useHandoffs(
  source: string,
  // Each message with a word that changes along with it.
  turns: { id: string; mark: string }[],
  online: boolean,
  // This one is already being followed where it is open.
  watched?: string,
) {
  const [state, set] = useState<{
    source: string;
    runs: Record<string, Handoff[]>;
  }>({ source, runs: {} });
  const runs = state.source === source ? state.runs : {};
  const asked = useRef({ source, marks: new Map<string, string>() });
  // Newer answers about a message win over slower, older ones.
  const turn = useRef(0);
  const newest = useRef(new Map<string, number>());
  // A Posse from before handoffs were shown says no, and isn't asked again.
  const unable = useRef(false);
  const [again, retry] = useState(0);
  const failures = useRef(0);
  if (asked.current.source !== source)
    asked.current = { source, marks: new Map() };

  function merge(ids: string[], found: Handoff[], ticket: number) {
    const fresh = ids.filter((id) => (newest.current.get(id) ?? 0) <= ticket);
    set((old) => {
      const before = old.source === source ? old.runs : {};
      const next = { ...before };
      let news = old.source !== source;
      for (const id of fresh) {
        const items = found.filter((h) => h.run === id);
        // The same list keeps its place, so the message isn't drawn again.
        if (JSON.stringify(items) === JSON.stringify(before[id] ?? none))
          continue;
        next[id] = items;
        news = true;
      }
      return news ? { source, runs: next } : old;
    });
  }
  async function look(ids: string[]) {
    const { marks } = asked.current;
    for (let i = 0; i < ids.length; i += most) {
      const part = ids.slice(i, i + most);
      const ticket = ++turn.current;
      for (const id of part) newest.current.set(id, ticket);
      try {
        const answer = await ask(source, { op: "handoffList", runs: part });
        merge(part, listed(answer, source, part), ticket);
        failures.current = 0;
      } catch (e) {
        if (e instanceof Refused && [400, 404, 405].includes(e.status)) {
          unable.current = true;
          return;
        }
        for (const id of part) marks.delete(id);
        // A lost look is tried a few times. The next news tries again anyway.
        if (++failures.current <= 3)
          setTimeout(() => retry((n) => n + 1), 4000);
      }
    }
  }
  const signature = turns.map((t) => t.id + " " + t.mark).join("\n");
  useEffect(() => {
    if (!online || !source || unable.current) return;
    // Several things often happen to a message at once.
    const timer = setTimeout(() => {
      const { marks } = asked.current;
      const due = turns.filter((t) => marks.get(t.id) !== t.mark);
      for (const t of due) marks.set(t.id, t.mark);
      if (due.length) void look(due.map((t) => t.id));
    }, 120);
    return () => clearTimeout(timer);
  }, [source, online, signature, again]);
  const waiting = turns
    .filter((t) => runs[t.id]?.some((h) => going(h) && h.id !== watched))
    .map((t) => t.id)
    .join(" ");
  useEffect(() => {
    if (!online || !waiting) return;
    return repeat(() => look(waiting.split(" ")), 3000, Infinity);
  }, [source, online, waiting]);
  return useMemo(
    () => ({
      of: (run: string): Handoff[] | undefined => runs[run],
      // Opening one brings news about it too.
      heard(h: Handoff) {
        const ticket = ++turn.current;
        newest.current.set(h.run, ticket);
        set((old) => {
          const items = old.source === source ? old.runs[h.run] : undefined;
          const at = items?.findIndex((x) => x.id === h.id) ?? -1;
          if (at < 0 || JSON.stringify(items![at]) === JSON.stringify(h))
            return old;
          return {
            source,
            runs: { ...old.runs, [h.run]: items!.with(at, h) },
          };
        });
      },
    }),
    [source, state],
  );
}
