import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./window.css";
import "./desktop.css";
import {
  hear,
  room,
  secrets,
  shut,
  still,
  tell,
  type Setup,
  type State,
  type Word,
} from "./point-mac.ts";
import type { Pointed } from "./point-context.tsx";
import { PointPick } from "./point-pick.tsx";
import { PointPicture } from "./point-picture.tsx";
import type { Edges } from "./point-place.ts";
import type { Turn } from "./point-reply.tsx";

// The page on the clear layer over the screen. It has no chat of its own: Posse
// sends the question and says what became of it.
declare global {
  interface Window {
    possePoint?: Setup;
  }
}
const setup = window.possePoint!;
const screen = { still, secrets, room };
let typed = setup.words;
// The newest ones, also after picking something in between.
const words = {
  get first() {
    return typed;
  },
  keep: keepWords,
};
// Posse has them too, so they are there after this page is gone.
function keepWords(text: string) {
  if (text === typed) return;
  typed = text;
  void tell({ kind: "words", text });
}
// Whatever is open here ends first, such as the microphone.
let gone = false;
async function leave(last?: Word) {
  if (gone) return;
  gone = true;
  if (last) await tell(last);
  page.unmount();
  await shut();
}

function Layer() {
  const [picking, pick] = useState(true);
  const [state, know] = useState<State>(setup);
  const [turns, hold] = useState<readonly Turn[]>([]);
  const [edges, keep] = useState<Edges>();
  const asking = useRef(new Map<string, (sent: boolean) => void>());
  const answer = (id: string, sent: boolean) => {
    asking.current.get(id)?.(sent);
    asking.current.delete(id);
  };
  useEffect(() => {
    const deaf = hear((word: Word) => {
      if (word.kind === "asked") answer(word.id, word.sent);
      else if (word.kind === "edges") keep(word.edges);
      else if (word.kind === "state") {
        const { turn, blocked, remaining, full } = word;
        know({ blocked, remaining, full });
        if (turn) hold((old) => [...old.filter((t) => t.id !== turn.id), turn]);
      }
    });
    void tell({ kind: "ready" });
    return deaf;
  }, []);
  const add = (file: File, text: string, what?: Pointed) => {
    const reader = new FileReader();
    reader.onerror = () => void leave();
    reader.onload = () =>
      void leave({ kind: "add", picture: String(reader.result), text, what });
    reader.readAsDataURL(file);
  };
  // A question that was typed before goes along with what it was about, as
  // long as the message has room for it. Otherwise it stays for the next time.
  const withWords = () => {
    const text = typed.trim();
    if (!text || text.length > (state.remaining ?? 0)) return "";
    keepWords("");
    return text;
  };
  const other = () => void leave({ kind: "other" });
  const refused = () => void leave({ kind: "refused" });
  const close = () => void leave();
  return (
    <div
      role="dialog"
      aria-modal
      aria-label="Point and chat"
      className="point-layer"
      style={{ "--bot": setup.color || undefined } as CSSProperties}
    >
      {picking ? (
        <PointPick
          full={state.full}
          edges={edges}
          add={(file, what) => add(file, withWords(), what)}
          ask={() => pick(false)}
          refused={refused}
          other={other}
          close={close}
        />
      ) : (
        <PointPicture
          {...setup}
          {...state}
          computer={false}
          screen={screen}
          edges={edges}
          words={words}
          turns={setup.answers ? turns : undefined}
          stop={setup.stops ? () => void tell({ kind: "stop" }) : undefined}
          ask={(id, text, files) =>
            new Promise((done) => {
              asking.current.set(id, done);
              // Posse may be asleep behind the layer. Nobody waits forever.
              setTimeout(answer, 25000, id, false);
              void tell({ kind: "ask", id, text, files });
            })
          }
          add={(file, text) => add(file, text)}
          pick={() => pick(true)}
          refused={refused}
          other={other}
          close={close}
        />
      )}
    </div>
  );
}
document.documentElement.dataset.appearance = setup.light ? "light" : "dark";
document.documentElement.classList.add("point-over");
const root = document.getElementById("root")!;
root.dataset.live = "true";
// A layer that broke is clear and would still catch every press.
const page = createRoot(root, { onUncaughtError: () => void shut() });
page.render(<Layer />);
