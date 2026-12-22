import { useState } from "react";
export type Trial = {
  title: string;
  steps: string[];
  edit: () => void;
  close: () => void;
};
export function Rehearsal({
  trial,
  frame,
  manual,
  claim,
  inspect,
  error,
}: {
  trial: Trial;
  frame: string;
  manual: boolean;
  claim: () => void;
  inspect: (x: number, y: number) => Promise<unknown>;
  error: string;
}) {
  const [index, step] = useState(0),
    [result, set] = useState(""),
    [busy, wait] = useState(false);
  const line = trial.steps[index];
  const stop =
    /\b(?:stop|send|submit|export|publish|pay|purchase|sign in|delete|approve|save|upload|checkout|download)\b/i.test(
      line ?? "",
    );
  const label = /^(?:right-)?click (.+)$/i.exec(line ?? "")?.[1];
  const ready = !label || result === "Target matches.";
  return (
    <div className="computer">
      <div className="desk-tools">
        <strong>{trial.title} · Dry run</strong>
        <small>Checks only. No clicks or typing reach the computer.</small>
        <button onClick={trial.close}>End test</button>
      </div>
      <div className="desk-tools">
        {!manual ? (
          <button disabled={busy || !frame} onClick={claim}>
            Take control to test
          </button>
        ) : !line ? (
          <small role="status">Review finished. Nothing ran.</small>
        ) : (
          <>
            <small>
              Step {index + 1} of {trial.steps.length} · {line}
            </small>
            {stop ? (
              <small role="status">
                Stopped before an action that needs review.
              </small>
            ) : (
              <>
                {label && (
                  <small>
                    Click the target in the preview to verify its label.
                  </small>
                )}
                <button
                  disabled={busy || !ready}
                  onClick={() => {
                    step(index + 1);
                    set("");
                  }}
                >
                  Next step
                </button>
              </>
            )}
            {result && <small role="status">{result}</small>}
            <button onClick={trial.edit}>Correct steps</button>
          </>
        )}
        {error && <small role="alert">{error}</small>}
      </div>
      {frame && (
        <img
          alt="Task test preview"
          draggable={false}
          src={frame}
          className={manual && label && !stop ? "manual" : ""}
          onClick={async (e) => {
            if (!manual || !label || stop || busy) return;
            const box = e.currentTarget.getBoundingClientRect();
            wait(true);
            const name = await inspect(
              Math.floor(((e.clientX - box.left) * 1024) / box.width),
              Math.floor(((e.clientY - box.top) * 680) / box.height),
            );
            set(
              !name || name === "pause"
                ? "Cannot verify this screen."
                : name === "position"
                  ? "Unknown target. Review the step manually."
                  : name === label
                    ? "Target matches."
                    : "The target changed. Correct the step before continuing.",
            );
            wait(false);
          }}
        />
      )}
    </div>
  );
}
