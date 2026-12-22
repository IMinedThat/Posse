import { useState, useRef } from "react";
import { api, modelName } from "./bots.tsx";
type InfoRow = {
  engine: string;
  model: string;
  auth: string;
  selection?: string;
  fixed_model: boolean;
  input_tokens?: number;
  output_tokens?: number;
  estimated_usd?: number;
  facts: {
    own: boolean;
    note: string;
    matches: number;
    created: string;
    name: string;
  }[];
};
export function openAnswerInfo(id: string) {
  const panel = document.getElementById("answer-" + id);
  panel?.showPopover();
  panel?.focus({ preventScroll: true });
}
export function AnswerInfo({ bot, id }: { bot: string; id: string }) {
  const [info, show] = useState<InfoRow>(),
    [error, fail] = useState(false);
  const attempt = useRef(0);
  return (
    <div
      popover="auto"
      tabIndex={-1}
      id={"answer-" + id}
      className="answer-info"
      onToggle={(e) => {
        const n = ++attempt.current;
        show(undefined);
        fail(false);
        if (e.currentTarget.matches(":popover-open"))
          api("preferences", bot, { op: "answerInfo", id })
            .then((r) => {
              if (attempt.current === n) show(r);
            })
            .catch(() => fail(true));
      }}
    >
      {info ? (
        <>
          <b>
            {info.engine
              ? modelName(info.model) || "Earlier reply"
              : "Workspace summary"}
          </b>
          <small>
            {info.selection ??
              (info.fixed_model ? "Routine override" : "Bot settings")}{" "}
            · {info.auth === "none" ? "Local" : info.auth}
          </small>
          {info.input_tokens != null && (
            <small>
              {info.input_tokens} input · {info.output_tokens} output tokens
            </small>
          )}
          {info.auth !== "none" && (
            <small>
              {info.estimated_usd == null
                ? "Cost unknown"
                : "Estimated $" + Number(info.estimated_usd).toFixed(4)}
            </small>
          )}
          {info.facts.length > 0 && (
            <>
              <b>Memories supplied</b>
              {info.facts.map((f, i) => (
                <div key={i}>
                  {f.note}
                  <small>
                    {f.own ? "Saved by this bot" : "Shared by " + f.name} ·{" "}
                    {new Date(f.created).toLocaleDateString()} ·{" "}
                    {f.matches
                      ? f.matches + " matching terms"
                      : "Recent memory"}
                  </small>
                </div>
              ))}
            </>
          )}
        </>
      ) : error ? (
        "Reply details unavailable."
      ) : (
        "Loading…"
      )}
    </div>
  );
}
