import { useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { canonical, type MailRule } from "../controller/mail-permissions.ts";
import type { Step } from "../controller/steps.ts";
import { Dialog } from "../ui/dialog.tsx";
import { useEscape } from "../ui/escape.ts";
import { MailRulesMenu } from "../ui/mail-rules-menu.tsx";
import { atRules, Permissions, type Place } from "../ui/permissions.tsx";
import "../ui/style.css";
import "../ui/desktop.css";
import "../ui/window.css";
import "../ui/settings.css";
import "../ui/change-card.css";

// The arrow beside Send and the page it opens, with a stand-in for Posse in the
// page itself. Nothing here can reach a mailbox. See mail-rules-menu.mjs, and
// permissions.mjs for the whole window.
let n = 0;
type Box = { only: boolean; rules: MailRule[] };
const posse = {
  drafting: true,
  mailbox: "work" as string | null,
  boxes: {
    work: { only: false, rules: [] },
    home: { only: false, rules: [] },
  } as Record<string, Box>,
  calls: [] as any[],
  // The next answers: a delay, a refusal, or nobody there.
  slow: 0,
  refuse: "",
  gone: false,
};
// The mailbox of the email, or the one that was picked in Settings.
const boxOf = (b: any): string | null =>
  b.id ? posse.mailbox : (b.account ?? null);
const view = (b: any) => {
  const id = boxOf(b);
  return {
    name: "Scout",
    drafting: posse.drafting,
    mailbox: id && {
      id,
      service: "Gmail",
      address: `sam@${id}.test`,
      unseen: false,
      ...posse.boxes[id],
    },
  };
};
const state = () => ({
  configured: true,
  durable: true,
  accounts: Object.keys(posse.boxes).map((id) => ({
    id,
    app: "gmail",
    label: id,
    active: true,
    address: `sam@${id}.test`,
  })),
  grants: [],
  undrafted: posse.drafting ? [] : ["scout"],
});
window.fetch = async (_url, init) => {
  const b = JSON.parse(init!.body as string);
  posse.calls.push(b);
  if (posse.slow) await new Promise((ok) => setTimeout(ok, posse.slow));
  if (posse.gone) throw new TypeError("Failed to fetch");
  const no = (error: string) =>
    new Response(JSON.stringify({ error }), { status: 409 });
  if (b.op === "state") return Response.json(state());
  if (b.op === "mailRules") return Response.json(view(b));
  if (posse.refuse) return no(posse.refuse);
  if (b.do === "drafting") posse.drafting = b.on;
  else {
    if (b.mailbox !== boxOf(b)) return no("Another mailbox now.");
    const box = posse.boxes[b.mailbox];
    if (b.do === "only") box.only = b.on;
    else {
      const rest = box.rules.filter((r) => r.id !== b.rule);
      if (b.do !== "add" && rest.length === box.rules.length)
        return no("This rule was changed.");
      const address = b.address && canonical(b.address);
      if (b.do !== "remove" && rest.some((r) => r.address === address))
        return no("Already in the list.");
      box.rules =
        b.do === "remove"
          ? rest
          : [...rest, { id: "r" + ++n, kind: b.kind, address }];
    }
  }
  return Response.json(view(b));
};
const step: Step = {
  n: 1,
  title: "Send email",
  service: "Gmail",
  write: true,
  ask: "one",
  state: "draft",
  revision: 1,
  asked: [],
};
const card = {
  step,
  recipients: ["ana@example.test"] as readonly string[],
  disabled: false,
  sent: 0,
};
const heard = new Set<() => void>();
let version = 0;
Object.assign(window, {
  posse,
  card,
  show(more: Partial<typeof card>) {
    Object.assign(card, more);
    version++;
    for (const tell of heard) tell();
  },
});
function Card() {
  useSyncExternalStore(
    (tell) => {
      heard.add(tell);
      return () => heard.delete(tell);
    },
    () => version,
  );
  const [, press] = useState(0);
  const [place, move] = useState<Place>();
  useEscape(!!place, () => move(undefined));
  const { sent, ...menu } = card;
  return (
    <>
      <div
        className="change mail"
        role="group"
        aria-label="Send email"
        data-open
      >
        <div className="change-answer">
          <button type="button">Discard</button>
          <div className="change-yes">
            <button
              type="button"
              className="white"
              disabled={card.disabled}
              onClick={() => press(++card.sent)}
            >
              Send
            </button>
            <MailRulesMenu
              bot="scout"
              {...menu}
              manage={(people) =>
                move({
                  bot: "scout",
                  email: { id: step.ask!, bot: "scout", people },
                })
              }
            />
          </div>
        </div>
      </div>
      {place && (
        <Dialog label="Settings" start={atRules} close={() => move(undefined)}>
          <div className="preferences">
            <div />
            <div className="preference-page">
              <Permissions
                bots={
                  [
                    { id: "scout", name: "Scout", auth: "chatgpt" },
                  ] as Parameters<typeof Permissions>[0]["bots"]
                }
                place={place}
                move={move}
                market={() => {}}
                computer={() => {}}
                sandbox={() => {}}
              />
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <div
    data-live
    style={{
      display: "flex",
      flexDirection: "column",
      padding: 40,
      minHeight: 700,
      background: "var(--canvas)",
      color: "var(--ink, #eee)",
    }}
  >
    <Card />
    <button id="elsewhere">Elsewhere</button>
  </div>,
);
