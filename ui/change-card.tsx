import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronRight, CircleAlert, Mail } from "lucide-react";
import { short, standing, suggestion, type Step } from "../controller/steps.ts";
import {
  gist,
  isLetter,
  isMail,
  laidOut,
  line,
  mailApps,
  stage,
  unmade,
} from "./changes.ts";
import { appRequest } from "./connected-apps.tsx";
import { Mark } from "./connector-logos.tsx";
import { useEscape } from "./escape.ts";
import { MailBoxes, MailText, problemsOf, reachOf } from "./mail-card.tsx";
import { usePen } from "./mail-edits.ts";
import { MailRulesMenu } from "./mail-rules-menu.tsx";
import { useSteady } from "./steady.ts";
import "./change-card.css";

type Row = { name: string; value: ReactNode };
const Rows = ({ rows }: { rows: Row[] }) =>
  rows.length > 0 && (
    <dl>
      {rows.map(({ name, value }) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
// The whole change, the way the app it belongs to would show it.
function Sheet({
  step,
  over,
  undo,
}: {
  step: Step;
  over: boolean;
  undo: ReactNode;
}) {
  const { head, rows, text, codes } = laidOut(step);
  const why = unmade(step, over);
  return (
    <div className="change-sheet">
      {head && <strong>{head}</strong>}
      <Rows rows={rows.filter((row) => row.value)} />
      {text.map((words, i) =>
        isLetter(step) ? (
          <MailText key={i} body={words} />
        ) : (
          <div key={i} className="change-text" tabIndex={0}>
            {words}
          </div>
        ),
      )}
      <Rows rows={codes} />
      {why && (
        <small>
          {[why, step.state === "failed" && step.result]
            .filter(Boolean)
            .join(". ")}
          {undo}
        </small>
      )}
    </div>
  );
}

// Discard folds a card and Undo opens it again, so the second click of a double
// click can land on a button that wasn't there before. That one means nothing.
type Press = "send" | "discard" | "undo";
const last: { press?: Press; at: number } = { at: 0 };
const undoes: Record<Press, Press> = {
  send: "undo",
  discard: "undo",
  undo: "discard",
};
function stray(press: Press, { detail }: { detail: number }) {
  const now = performance.now();
  if (last.press === undoes[press] && (detail > 1 || now - last.at < 600))
    return true;
  last.press = press;
  last.at = now;
  return false;
}
// Discarded while this window was open. Those offer Undo on their one line, and
// older ones once they are unfolded.
const recent = new Set<string>();
// What an email needs before it can go out. The sign-in happens in the browser,
// and then Send comes up here by itself.
type SignIn = { app: string; url?: string; opened?: boolean };
function Connect({
  step,
  signIn,
  over,
  begin,
}: {
  step: Step;
  signIn?: SignIn;
  // They are done with this email.
  over: boolean;
  begin: (app: string) => Promise<void>;
}) {
  const [busy, wait] = useState(false);
  const again = step.needs === "signin";
  const own = mailApps.find((app) => app.name === short(step.service!));
  const [first] = mailApps;
  const app =
    (again ? own : mailApps.find((a) => a.id === signIn?.app)) ?? first;
  const start = async (id: string) => {
    wait(true);
    await begin(id);
    wait(false);
  };
  return (
    <>
      {!again &&
        mailApps
          .filter((other) => other !== app)
          .map((other) => (
            <button
              key={other.id}
              type="button"
              disabled={busy || over}
              onClick={() => void start(other.id)}
            >
              Use {other.name}
            </button>
          ))}
      <button
        type="button"
        className="white"
        disabled={busy || over}
        onClick={() => void start(app.id)}
      >
        {signIn
          ? "Open again"
          : (again ? "Sign in to " : "Connect ") + app.name}
      </button>
    </>
  );
}

// A change in a connected app. The person reads the whole of it and decides.
// Afterwards it is one line, which opens again. Several of a kind share one.
export function ChangeCard({
  bot,
  steps,
  online,
  over,
  setUp,
  manageRules,
}: {
  bot: string;
  steps: Step[];
  online: boolean;
  over: boolean;
  // Goes to Marketplace, where there is more to do than one sign-in.
  setUp?: (app: string) => void;
  // Goes to the rules for this email, with everyone who is on it.
  manageRules?: (email: string, people: string[]) => void;
}) {
  const [step] = steps;
  const waits = standing(step, over) === "now";
  const mail = isMail(step);
  const verb = step.write ? step.title.split(" ")[0] : "Allow";
  const [open, unfold] = useState(false);
  // What was pressed, until there is news about the step itself. The card of an
  // email can also change for other reasons, so its answer says which news.
  type Pressed = { on: Step; allow: boolean; until?: number };
  const [pressed, press] = useState<Pressed>();
  const answer =
    pressed &&
    (mail
      ? step.state === "draft" &&
        !((step.revision ?? 0) >= (pressed.until ?? Infinity))
      : pressed.on === step)
      ? pressed
      : undefined;
  const deciding = useRef<Step | boolean>(undefined);
  const [undoing, undo] = useState(false);
  // Its buttons go when it folds or opens, and the keyboard stays on the card.
  const card = useRef<HTMLDivElement>(null);
  const hold = useRef(false);
  useEffect(() => {
    if (hold.current) card.current?.focus({ preventScroll: true });
    hold.current = false;
  }, [waits]);
  // What they changed on the card themselves.
  const pen = usePen(bot, step);
  const boxes = useRef<HTMLDivElement>(null);
  const [tools, place] = useState<HTMLElement | null>(null);
  const [tried, attempt] = useState(false);
  const editing = mail && step.state === "draft" && pen;
  const problems = editing ? problemsOf(step, pen) : [];
  // An answer that didn't count. It stays, also when the question is closed.
  const [missed, tell] = useState("");
  // An email that couldn't go out waits again and says why.
  const trouble = useSteady(
    missed || pen?.problem || (step.state === "draft" && step.result),
  );
  // Why it should be looked at more closely, once they ask.
  const id = useId();
  const review = mail && waits && !!step.why;
  const [explained, explain] = useState(false);
  useEscape(review && explained, () => {
    if (!card.current?.contains(document.activeElement)) return false;
    explain(false);
  });
  const [signIn, follow] = useState<SignIn>();
  useEffect(() => follow(undefined), [step.needs]);
  // This is what fetch throws when nobody answered at all.
  const problem = (e: unknown, lost: string) =>
    tell(e instanceof TypeError ? lost : (e as Error).message);
  async function send(allow: boolean) {
    // A double click is one answer.
    if (deciding.current === step) return;
    deciding.current = step;
    press({ on: step, allow });
    tell("");
    try {
      await appRequest(bot, "decide", {
        id: step.ask,
        revision: step.revision,
        allow,
      });
    } catch (e) {
      deciding.current = undefined;
      press(undefined);
      problem(
        e,
        "Couldn’t reach Posse, so your answer may not have arrived. If this is still open, answer again.",
      );
    }
  }
  // Exactly what is on the card goes along, with the version it is about. If it
  // changed anywhere else, Posse sends nothing and shows the new one first.
  async function answerMail(allow: boolean) {
    if (!pen || deciding.current || answer) return;
    if (allow && problems.length) {
      attempt(true);
      const at = boxes.current?.querySelector(
        `[data-box="${problems[0].box}"]`,
      );
      (at?.matches(".mail-box")
        ? (at as HTMLElement)
        : at?.querySelector<HTMLElement>(".mail-box")
      )?.focus();
      return;
    }
    deciding.current = true;
    // It may have been unfolded for Undo. A new answer leaves one line again.
    unfold(false);
    press({ on: step, allow });
    tell("");
    try {
      // The last words come back too, if they undo this.
      if (!allow) await pen.save();
      await pen.settled();
      const { revision } = await appRequest(bot, "decide", {
        id: step.ask,
        revision: pen.revision,
        allow,
        ...(allow && { edits: pen.changes() }),
      });
      if (allow) pen.done(revision);
      else {
        pen.rest(revision);
        recent.add(step.ask!);
        hold.current = !!card.current?.contains(document.activeElement);
      }
      press({ on: step, allow, until: revision });
    } catch (e) {
      press(undefined);
      problem(
        e,
        "Couldn’t reach Posse, so your answer may not have arrived. If this is still open, answer again.",
      );
    } finally {
      deciding.current = undefined;
    }
  }
  // Back on its card as it was. Nothing is sent, and Send needs a press of its own.
  async function bringBack({ ask, revision }: Step) {
    if (deciding.current) return;
    deciding.current = true;
    undo(true);
    tell("");
    try {
      await appRequest(bot, "restore", { id: ask, revision });
      attempt(false);
      hold.current = true;
    } catch (e) {
      // Nothing moved, so the next press is meant.
      last.press = undefined;
      problem(e, "Couldn’t reach Posse. Try again.");
    } finally {
      deciding.current = undefined;
      undo(false);
    }
  }
  const back = (one: Step) =>
    mail && one.ask && one.state === "declined" ? (
      <button
        type="button"
        className="change-undo"
        aria-label="Undo discard"
        disabled={!online || undoing}
        onClick={(e) => {
          if (!stray("undo", e)) void bringBack(one);
        }}
      >
        Undo
      </button>
    ) : null;
  const decide = (allow: boolean, e: { detail: number }) => {
    if (!mail) return void send(allow);
    if (!stray(allow ? "send" : "discard", e)) void answerMail(allow);
  };
  async function connect(app: string) {
    tell("");
    try {
      const { setup, link } = await appRequest(bot, "connect", {
        id: step.ask,
        app,
      });
      if (setup) setUp?.(setup);
      if (link) follow({ app, ...link });
    } catch (e) {
      problem(e, "Couldn’t reach Posse. Try again.");
    }
  }
  const leaving = answer?.allow || !["asks", "draft"].includes(step.state);
  const { name, became } = line(steps, over);
  const about = open
    ? ""
    : steps
        .map((one) => gist(one, steps.length > 1))
        .filter(Boolean)
        .join(", ");
  const mark = mail ? (
    <span className="change-mark">
      <Mail aria-hidden />
    </span>
  ) : (
    <Mark name={name} />
  );
  return (
    <div
      ref={card}
      tabIndex={-1}
      className={"change" + (mail ? " mail" : "")}
      data-vault-private={step.service === "Vault" || undefined}
      data-open={waits || open || undefined}
      data-trouble={(mail && waits && !leaving && !!step.result) || undefined}
      role="group"
      aria-label={step.title}
    >
      {waits ? (
        <div className="change-line">
          {mark}
          <b>{name}</b>
          {mail ? (
            <span>{stage(step, leaving)}</span>
          ) : (
            // The button already says “Send”.
            verb !== "Send" && <span>{step.title}</span>
          )}
          {review && (
            <button
              type="button"
              id={id + "review"}
              className="mail-review"
              aria-expanded={explained}
              aria-controls={id + "why"}
              onClick={() => explain(!explained)}
            >
              <CircleAlert aria-hidden />
              {suggestion.title}
            </button>
          )}
        </div>
      ) : (
        <div className="change-top">
          <button
            type="button"
            className="change-line"
            aria-expanded={open}
            onClick={() => unfold(!open)}
          >
            {mark}
            <b>{name}</b>
            <span>
              {became}
              {about && " · " + about}
            </span>
            <ChevronRight className="unfold" aria-hidden />
          </button>
          {!open && steps.length === 1 && recent.has(step.ask!) && back(step)}
        </div>
      )}
      {review ? (
        <small id={id + "why"} className="mail-review-why" hidden={!explained}>
          {suggestion.text}
        </small>
      ) : (
        waits && step.why && <small className="change-why">{step.why}</small>
      )}
      {editing ? (
        <MailBoxes
          {...{ step, pen, problems }}
          asked={tried}
          busy={!!answer}
          sheet={boxes}
          tools={tools}
        />
      ) : (
        (waits || open) &&
        steps.map((one) => (
          <Sheet key={one.n} step={one} over={over} undo={back(one)} />
        ))
      )}
      {waits && !online && (
        <small role="status">Reconnect to check this request.</small>
      )}
      {trouble && <small role="alert">{trouble}</small>}
      {waits && signIn && (
        <small role="status">
          {signIn.opened
            ? "Finish in your browser. Then you can send it from here."
            : "Open this address in your browser to sign in. Then you can send it from here."}
          {!signIn.opened && (
            <input
              readOnly
              aria-label="Address of the sign-in page"
              value={signIn.url}
              onFocus={(e) => e.target.select()}
            />
          )}
        </small>
      )}
      {waits && (
        <div className="change-answer">
          {mail && <div ref={place} className="mail-slot" />}
          {!leaving && (
            <button
              type="button"
              disabled={!online || !!answer}
              onClick={(e) => decide(false, e)}
            >
              Discard
            </button>
          )}
          {step.needs ? (
            <Connect
              {...{ step, signIn }}
              over={!online || !!answer}
              begin={connect}
            />
          ) : (
            <div className="change-yes">
              <button
                type="button"
                className="white"
                disabled={
                  !online ||
                  !!answer ||
                  leaving ||
                  (step.service === "Vault" && !step.asked?.length)
                }
                // It can still be pressed, and then says what is missing.
                aria-disabled={problems.length > 0 || undefined}
                aria-describedby={review ? id + "review" : undefined}
                onClick={(e) => decide(true, e)}
              >
                {leaving ? verb.replace(/e$/, "") + "ing…" : verb}
              </button>
              {editing && !leaving && (
                <MailRulesMenu
                  bot={bot}
                  step={step}
                  recipients={reachOf(step, pen)}
                  disabled={!online || !!answer}
                  manage={(people) => manageRules?.(step.ask!, people)}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
