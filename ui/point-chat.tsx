import { decodeBase64 } from "./base64.ts";
import { useEffect, useRef, useState } from "react";
import { MousePointerClick } from "lucide-react";
import { native } from "./alerts.ts";
import { access, hear, open, settings, shut, tell } from "./point-mac.ts";
import { fileName, pointed } from "./point-context.tsx";
import { kept, PointPicture, type PointChatProps } from "./point-picture.tsx";
export type { PointChatProps };

// Point at anything on this Mac and ask about it. Posse gets out of the way
// for that. Where it can't see the screen, one picture does the same.
export function PointChat(props: PointChatProps) {
  const [way, go] = useState<"" | "screen" | "allow" | "picture">(
    native() ? "" : "picture",
  );
  const [problem, report] = useState("");
  // It was allowed when it opened, and then macOS gave no picture.
  const [refused, refuse] = useState(false);
  useEffect(() => {
    if (way) return;
    let here = true;
    void access().then(
      (now) =>
        here &&
        go(now === "on" ? "screen" : now === "off" ? "allow" : "picture"),
    );
    return () => {
      here = false;
    };
  }, [way]);
  if (way === "picture") return <PointPicture {...props} />;
  if (way === "allow")
    return (
      <Allow
        refused={refused}
        other={() => go("picture")}
        again={() => {
          refuse(false);
          go("");
        }}
      />
    );
  if (way === "screen" && !problem)
    return (
      <OnScreen
        {...props}
        other={() => go("picture")}
        failed={(why) => report(why)}
        refused={() => {
          refuse(true);
          go("allow");
        }}
      />
    );
  return (
    <div className="point-chat">
      {problem && (
        <>
          <small role="alert">{problem}</small>
          <div className="point-choices">
            <button className="white" onClick={() => report("")}>
              Try again
            </button>
            <button onClick={() => go("picture")}>Use a picture</button>
          </div>
        </>
      )}
    </div>
  );
}

function Allow({
  refused,
  other,
  again,
}: {
  // macOS said yes before and still gave no picture, so asking it proves
  // nothing. Whoever is here presses Try again.
  refused: boolean;
  other: () => void;
  again: () => void;
}) {
  const [asked, ask] = useState(refused);
  // They were in System Settings, and macOS still says no.
  const [still, stay] = useState(false);
  const been = useRef(false);
  // Someone who comes back from System Settings doesn't press anything twice.
  useEffect(() => {
    if (!asked) return;
    let here = true;
    const look = () =>
      void access().then((now) => {
        if (!here) return;
        if (now === "on" && !refused) again();
        else if (been.current && now !== "on") stay(true);
      });
    window.addEventListener("focus", look);
    return () => {
      here = false;
      window.removeEventListener("focus", look);
    };
  }, [asked]);
  return (
    <div className="point-chat">
      <p className="point-lead">
        {refused
          ? "macOS didn’t let Posse see your screen. Your message is still here, and nothing was added or sent."
          : "Point at anything on your Mac and ask about it. For that, macOS has to let Posse see your screen."}
      </p>
      {!refused && (
        <p className="point-lead">
          Posse takes one picture when you press, keeps the part you chose and
          puts it in your message. Nothing is sent before you say so.
        </p>
      )}
      {asked && (
        <small role="status">
          {still
            ? "macOS still says no. If Posse is already turned on there, quit Posse and open it again. A picture works without this."
            : "Turn on Posse under Screen Recording. If macOS asks you to reopen Posse, do that and press Point and chat again."}
        </small>
      )}
      <div className="point-choices">
        <button
          className="white"
          // Someone who was just on the other screen has no focus here yet.
          autoFocus={refused}
          onClick={() => {
            // The first time macOS asks by itself. After that only its settings
            // can change it.
            if (asked) {
              been.current = true;
              return void settings();
            }
            void access(true).then((now) =>
              now === "on" ? again() : ask(true),
            );
          }}
        >
          {asked ? "Open System Settings" : "Allow in macOS"}
        </button>
        {(refused || still) && <button onClick={again}>Try again</button>}
        <button onClick={other}>Use a picture</button>
      </div>
    </div>
  );
}

// The chat's side of the layer. Posse is minimized meanwhile, so this is only
// seen by someone who brings it back.
function OnScreen({
  other,
  failed,
  refused,
  ...props
}: PointChatProps & {
  other: () => void;
  failed: (why: string) => void;
  refused: () => void;
}) {
  const now = useRef(props);
  now.current = props;
  const leaving = useRef<() => void>(undefined);
  const [asked, setAsked] = useState("");
  useEffect(() => {
    let here = true;
    // A layer that never comes up would leave nothing on screen to press.
    const late = setTimeout(() => stop("Point and chat didn’t open."), 9000);
    function stop(why: string) {
      if (!here) return;
      leaving.current = () => failed(why);
      void shut();
      failed(why);
    }
    const deaf = hear((word) => {
      if (!here) return;
      const { ask, add, bot, stop: end } = now.current;
      if (word.kind === "ready") {
        clearTimeout(late);
        void tell({ kind: "state", ...state(now.current) });
      } else if (word.kind === "ask")
        void ask(word.id, word.text, word.files)
          .catch(() => false)
          .then((sent) => {
            if (sent) {
              // The layer may be gone by now and can't say it itself.
              kept.delete(bot);
              setAsked(word.id);
            }
            return tell({ kind: "asked", id: word.id, sent });
          });
      else if (word.kind === "stop") end?.();
      else if (word.kind === "words") {
        if (word.text.trim()) kept.set(bot, word.text);
        else kept.delete(bot);
      } else if (word.kind === "add") {
        const { what, text } = word;
        const file = unpacked(word.picture, what && fileName(what, ""));
        if (file && what) pointed.set(file, what);
        leaving.current = file && (() => add(file, text));
      } else if (word.kind === "other") leaving.current = other;
      else if (word.kind === "refused") leaving.current = refused;
      else if (word.kind === "closed") (leaving.current ?? now.current.close)();
    });
    const { bot, name, color, local, listens, billed, turns } = now.current;
    void open({
      bot,
      name,
      color,
      local,
      listens,
      billed: !!billed,
      answers: !!turns,
      stops: !!now.current.stop,
      words: kept.get(bot) ?? "",
      light: document.documentElement.dataset.appearance === "light",
      ...state(now.current),
    }).catch((e: unknown) =>
      stop(typeof e === "string" ? e : "Point and chat didn’t open."),
    );
    return () => {
      here = false;
      clearTimeout(late);
      deaf();
      // Whatever closed this in Posse, such as another chat, ends the pointing.
      void shut();
    };
  }, []);
  const turn = props.turns?.find((t) => t.id === asked);
  useEffect(() => {
    void tell({
      kind: "state",
      ...state(props),
      turn: turn && {
        id: turn.id,
        text: turn.text,
        status: turn.status,
        detail: turn.detail,
        steps: turn.steps,
      },
    });
  }, [props.blocked, props.remaining, props.full, turn]);
  return (
    <div className="point-chat">
      <p className="point-lead">
        <MousePointerClick /> Click anything on your screen to add it to your
        message to {props.name}.
      </p>
      <div className="point-choices">
        <button onClick={() => void shut()}>Stop pointing</button>
      </div>
    </div>
  );
}
const state = ({ blocked, remaining, full }: PointChatProps) => ({
  blocked,
  remaining,
  full,
});
// The picture comes from the layer as text, which is all the windows can pass.
export function unpacked(address: string, name = "pointed-at") {
  const [, type, data] =
    /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(address) ?? [];
  if (!data) return;
  const bytes = decodeBase64(data);
  return new File(
    [bytes],
    name.replace(/\.jpg$/, "") + (type === "image/png" ? ".png" : ".jpg"),
    { type },
  );
}
