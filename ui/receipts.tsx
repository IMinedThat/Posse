import { useState } from "react";
import { api } from "./bots.tsx";
const labels: Record<string, string> = {
  bots: "Profile",
  knowledge: "Memory",
  client_grants: "Client key",
  integrations: "Integration",
  skill_versions: "Task version",
  routines: "Routine",
  handoffs: "Handoff",
};
type Receipt = {
  resource: string;
  operation: string;
  target: string;
  recorded: string;
};
export function Receipts({ bot }: { bot: string }) {
  const [rows, list] = useState<Receipt[]>(),
    [error, fail] = useState(false);
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) {
          fail(false);
          api("preferences", bot, { op: "receipts" })
            .then(list)
            .catch(() => fail(true));
        }
      }}
    >
      <summary>Change history</summary>
      <small>
        Latest 100 changes, including automatic schedule updates. Private
        content is omitted.
      </small>
      {error ? (
        <small>Couldn’t load changes.</small>
      ) : rows?.length === 0 ? (
        <small>No changes recorded.</small>
      ) : (
        rows?.map((row, i) => (
          <div className="change" key={i}>
            {labels[row.resource]} ·{" "}
            {row.operation === "INSERT"
              ? "added"
              : row.operation === "DELETE"
                ? "removed"
                : "updated"}
            <small>
              {new Date(row.recorded).toLocaleString()} ·{" "}
              {row.target.slice(0, 8)}
            </small>
          </div>
        ))
      )}
    </details>
  );
}
