import { useState } from "react";
import { outcome } from "../controller/cadence.ts";
type Turn = { prompt: string; text: string; status: string; detail: string };
export function mask(text: string) {
  return text
    .replace(/^(?:> .*(?:\r?\n|$))+/gm, "[quoted text omitted]\n")
    .replace(
      /-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?-----END [^\n]*PRIVATE KEY-----/g,
      "[key]",
    )
    .replace(
      /\b(?:authorization|cookie|password|api[-_ ]?key|access[-_ ]?token|secret)\s*[:=]\s*[^\n]+/gi,
      "[credential]",
    )
    .replace(
      /\b(?:Bearer\s+|sk-|ghp_|github_pat_|xox[bp]-)[\w./+=-]{8,}/gi,
      "[credential]",
    )
    .replace(/https?:\/\/[^\s]+/gi, "[link]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]");
}
export function Transcript({
  messages,
  name,
  close,
}: {
  messages: Turn[];
  name: string;
  close: () => void;
}) {
  const [rows, edit] = useState(() =>
    messages.map((m) => ({
      you: mask(m.prompt),
      bot: mask(
        m.text || (m.status === "schedule" ? outcome(m.detail) : m.status),
      ),
      include: true,
    })),
  );
  const [json, format] = useState(false);
  const chosen = rows
    .filter((r) => r.include)
    .map(({ you, bot }) => ({ you, bot }));
  const text = json
    ? JSON.stringify({ name: mask(name), messages: chosen }, null, 2)
    : chosen
        .map((r) => ["## You", r.you, "## " + mask(name), r.bot].join("\n\n"))
        .join("\n\n");
  return (
    <div className="identity">
      <small>
        Review the copy before sharing. Common credentials, email addresses,
        links and quotes are masked. Check for other private details. Your chat
        stays unchanged.
      </small>
      {rows.map((r, i) => (
        <details key={i}>
          <summary>
            {r.include ? "" : "Excluded · "}
            {r.you.slice(0, 55)}
          </summary>
          <label>
            <input
              type="checkbox"
              checked={r.include}
              onChange={(e) =>
                edit(
                  rows.map((row, j) =>
                    j === i ? { ...row, include: e.target.checked } : row,
                  ),
                )
              }
            />
            Include exchange
          </label>
          {(["you", "bot"] as const).map((field) => (
            <label key={field}>
              {field === "you" ? "You" : name}
              <textarea
                rows={4}
                value={r[field]}
                onChange={(e) =>
                  edit(
                    rows.map((row, j) =>
                      i === j ? { ...row, [field]: e.target.value } : row,
                    ),
                  )
                }
              />
            </label>
          ))}
        </details>
      ))}
      <label>
        Format
        <select
          value={json ? "JSON" : "Markdown"}
          onChange={(e) => format(e.target.value === "JSON")}
        >
          <option>Markdown</option>
          <option>JSON</option>
        </select>
      </label>
      <details>
        <summary>Preview file</summary>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {text}
        </pre>
      </details>
      <button
        disabled={!chosen.length}
        onClick={() => {
          const link = document.createElement("a");
          link.href = URL.createObjectURL(
            new Blob([text], {
              type: json ? "application/json" : "text/markdown",
            }),
          );
          link.download = "conversation." + (json ? "json" : "md");
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          close();
        }}
      >
        Save reviewed copy
      </button>
    </div>
  );
}
