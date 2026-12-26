import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { Step } from "../controller/steps.ts";
import { ChangeCard } from "../ui/change-card.tsx";
import "../ui/style.css";
import "../ui/desktop.css";

// One email on its card, with a stand-in for Posse in the page itself. Nothing
// here can reach a mailbox. See mail-editor.mjs.
const first = {
  Subject: "Lunch",
  To: "ana@example.test",
  Cc: "",
  Bcc: "",
  Message: "See you Friday at ten.",
};
const names = {
  subject: "Subject",
  to: "To",
  cc: "Cc",
  bcc: "Bcc",
  body: "Message",
} as const;
let step: Step = {
  n: 1,
  title: "Send email",
  service: "Gmail",
  write: true,
  ask: "one",
  state: "draft",
  revision: 1,
  asked: [["From", "sam@work.test"], ...Object.entries(first)],
};
const calls: any[] = [];
// What reached the rest of the window, where the app has its own shortcuts.
const reached: string[] = [];
window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.length === 1) reached.push(e.key);
});
const heard = new Set<() => void>();
function news(more: Partial<Step>) {
  step = { ...step, ...more, revision: step.revision! + 1 };
  for (const tell of heard) tell();
  return step.revision;
}
const boxes = () => Object.fromEntries(step.asked!);
const slow = { ms: 0 };
window.fetch = async (_url, init) => {
  const call = JSON.parse(init!.body as string);
  calls.push(call);
  if (slow.ms) await new Promise((ok) => setTimeout(ok, slow.ms));
  const { op, edits = {}, allow, revision } = call;
  const no = (error: string) =>
    new Response(JSON.stringify({ error }), { status: 409 });
  if (op === "restore") {
    if (step.state !== "declined" || revision !== step.revision)
      return no("This email changed in the meantime.");
    return Response.json({ revision: news({ state: "draft" }) });
  }
  if (step.state !== "draft") return no("This email was already discarded.");
  const now: Record<string, string> = boxes();
  for (const [box, { was, now: next }] of Object.entries<any>(edits)) {
    const name = names[box as keyof typeof names];
    if (now[name] !== was) return no("This was also changed somewhere else.");
    now[name] = next;
  }
  const asked = Object.entries(now);
  if (op === "edit")
    return Response.json({
      revision: news({ asked }),
      current: true,
      boxes: Object.fromEntries(
        Object.entries(names).map(([box, name]) => [box, now[name]]),
      ),
    });
  if (allow && revision !== step.revision)
    return no("Check the updated email.");
  return Response.json({
    revision: news({ asked, state: allow ? "done" : "declined" }),
  });
};
// Another email, on a card nobody has touched.
function another(
  words: Record<string, string> = {},
  { without = [], ...more }: Partial<Step> & { without?: string[] } = {},
) {
  step = { ...step, title: "Send email", ask: step.ask + "+", state: "draft" };
  calls.length = 0;
  const asked = Object.entries({
    From: "sam@work.test",
    ...first,
    ...words,
  }).filter(([name]) => !without.includes(name));
  news({ asked, result: "", needs: null, ...more });
}
Object.assign(window, {
  posse: {
    calls,
    reached,
    slow,
    boxes,
    another,
    news,
    state: () => step.state,
  },
});
function Card() {
  const now = useSyncExternalStore(
    (tell) => {
      heard.add(tell);
      return () => heard.delete(tell);
    },
    () => step,
  );
  return <ChangeCard key={now.ask} bot="scout" steps={[now]} online over />;
}
createRoot(document.getElementById("root")!).render(
  <div
    data-live
    style={{ display: "flex", flexDirection: "column", padding: 40 }}
  >
    <Card />
    <button id="elsewhere">Elsewhere</button>
  </div>,
);
