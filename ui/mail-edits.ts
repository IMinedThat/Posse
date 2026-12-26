import { useEffect, useSyncExternalStore } from "react";
import type { Box } from "../controller/mail-rules.ts";
import type { Step } from "../controller/steps.ts";
import { appRequest } from "./connected-apps.tsx";
import { Pen, type Boxes } from "./pen.ts";

// They outlive the card, which goes away when another chat is opened.
const pens = new Map<string, Pen>();
const known: Record<string, Box> = {
  To: "to",
  Cc: "cc",
  Bcc: "bcc",
  Subject: "subject",
  Message: "body",
  Reply: "body",
};
export const boxesOf = (step: Step) =>
  Object.fromEntries(
    (step.asked ?? []).flatMap(([name, value]) =>
      known[name] ? [[known[name], value]] : [],
    ),
  ) as Boxes;
const quiet = () => () => {};
export function usePen(bot: string, step: Step) {
  const { ask, state } = step;
  let pen = ask ? pens.get(ask) : undefined;
  if (state === "draft" && ask) {
    if (!pen) {
      pen = new Pen((op, data) => appRequest(bot, op, { id: ask, ...data }));
      pens.set(ask, pen);
    }
    pen.hear(boxesOf(step), step.revision ?? 0);
  }
  useSyncExternalStore(pen?.subscribe ?? quiet, pen?.state ?? (() => 0));
  // It was sent, discarded or replaced, so there is nothing to change anymore.
  // Only a change that came too late still has something to say.
  const over = !!pen && !["draft", "sending"].includes(state) && !pen.unsaved;
  useEffect(() => {
    if (over) pens.delete(ask!);
  }, [over, ask]);
  return pen;
}
// The window is about to go away.
if (typeof window !== "undefined") {
  const all = () => {
    for (const pen of pens.values()) if (pen.unsaved) void pen.save();
  };
  window.addEventListener("pagehide", all);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) all();
  });
}
