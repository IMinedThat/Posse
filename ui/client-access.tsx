import { useState } from "react";
import { api } from "./bots.tsx";
const options = [
  ["status", "Check busy status"],
  ["routines", "Read schedule times"],
  ["message", "Submit local tasks and read only their answers"],
  ["notes", "Read, save or discard pending notes"],
];
type Grant = {
  id: string;
  label: string;
  expires: string;
  scopes: string[];
  used?: string;
};
export function ClientAccess({
  bot,
  generation,
}: {
  bot: string;
  generation?: number;
}) {
  const [items, set] = useState<Grant[]>([]),
    [secret, reveal] = useState<{ id: string; token: string }>(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [open, expand] = useState(false);
  async function request(body: Record<string, unknown>) {
    lock(true);
    fail("");
    try {
      if (body.op !== "list") {
        const result = await api("clients", bot, body);
        reveal(result.token ? result : undefined);
      }
      set((await api("clients", bot, { op: "list" })).items);
    } catch {
      fail(
        "Couldn’t update access. Reopen this panel to check current permissions.",
      );
    } finally {
      lock(false);
    }
  }
  return (
    <details
      onToggle={(e) => {
        expand(e.currentTarget.open);
        reveal(undefined);
        if (e.currentTarget.open) void request({ op: "list" });
      }}
    >
      <summary>Local apps &amp; scripts</summary>
      {open && (
        <>
          <small>
            Only give a key to an app you trust. It works on this host for this
            bot. Changing its model or deactivating the bot revokes it.
          </small>
          <small>
            MCP · {location.origin}/mcp
            <br />
            Scripts · {location.origin}/api/v1
          </small>
          {items.map((item) => (
            <article key={item.id}>
              <strong>{item.label}</strong>
              <small>
                {item.scopes.join(", ")} · expires{" "}
                {new Date(item.expires).toLocaleString()}
              </small>
              {item.used && (
                <small>Last used {new Date(item.used).toLocaleString()}</small>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => request({ op: "revoke", id: item.id })}
              >
                Revoke {item.label}
              </button>
            </article>
          ))}
          {secret ? (
            <>
              <small>
                This key is shown once. Keep it out of chats and logs.
              </small>
              <input
                aria-label="Client key"
                type="password"
                autoComplete="off"
                readOnly
                value={secret.token}
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(secret.token);
                  } catch {
                    fail("Clipboard unavailable. Select the key to copy it.");
                  }
                }}
              >
                Copy key
              </button>
              <button type="button" onClick={() => reveal(undefined)}>
                Done
              </button>
            </>
          ) : (
            <form
              className="identity"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                void request({
                  op: "issue",
                  label: fields.get("label"),
                  permissions: fields.getAll("permissions"),
                  hours: Number(fields.get("hours")),
                  generation,
                });
              }}
            >
              <label>
                App name
                <input name="label" required maxLength={60} />
              </label>
              {options.map(([value, title]) => (
                <label key={value}>
                  <input
                    type="checkbox"
                    name="permissions"
                    value={value}
                    defaultChecked={value === "status"}
                  />
                  {title}
                </label>
              ))}
              <label>
                Expires after
                <select name="hours">
                  <option value="1">One hour</option>
                  <option value="24">One day</option>
                  <option value="168">One week</option>
                </select>
              </label>
              <button disabled={busy || generation === undefined}>
                Create access key
              </button>
            </form>
          )}
          {error && <small role="alert">{error}</small>}
        </>
      )}
    </details>
  );
}
