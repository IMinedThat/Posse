import {
  Check,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  Minus,
} from "lucide-react";
import { Fragment } from "react";
import { standing, type Step } from "../controller/steps.ts";
import { asWords, place, said, unmade } from "./changes.ts";
import "./steps.css";

const marks = { now: Ellipsis, done: Check, check: CircleAlert, not: Minus };

// One step on one line, with what was asked and what came back behind it.
function Entry({ step, over }: { step: Step; over: boolean }) {
  const Mark = marks[standing(step, over)];
  const named = step.asked?.filter(([name, value]) => name && value) ?? [];
  // A search is told apart by its words.
  const words = step.asked
    ?.filter(([name]) => !name)
    .map(([, value]) => value)
    .join(" ");
  const why = step.state === "draft" ? "Waits for you" : unmade(step, over);
  // Data is for the bot. A person gets whatever is said in words.
  const result = /^\s*[{[]/.test(step.result ?? "") ? "" : step.result;
  const line = (
    <>
      <Mark aria-hidden />
      <span>
        {said(step, over)} {words && <q>{words}</q>}
        {place(step) && <small>{place(step)}</small>}
        {why && <small>{why}</small>}
      </span>
    </>
  );
  return (
    <li data-vault-private={step.service === "Vault" || undefined}>
      {named.length || result ? (
        <details>
          <summary className="step">
            {line}
            <ChevronRight className="unfold" aria-hidden />
          </summary>
          {named.length > 0 && (
            <dl>
              {named.map(([name, value]) => (
                <Fragment key={name}>
                  <dt>{name}</dt>
                  <dd>{asWords(step, name, value)}</dd>
                </Fragment>
              ))}
            </dl>
          )}
          {result && <p>{result}</p>}
        </details>
      ) : (
        <div className="step">{line}</div>
      )}
    </li>
  );
}

// Everything a reply did, in order, however it ended. The chat itself only says
// what a person has to know. See closing() for that.
export const Steps = ({ steps, over }: { steps: Step[]; over: boolean }) => (
  <ol className="steps">
    {steps.map((step) => (
      <Entry key={step.n} step={step} over={over} />
    ))}
  </ol>
);
