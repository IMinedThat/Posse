import { useEffect, useRef, useState } from "react";
import "./computer-care.css";
type Device = {
  id: string;
  name: string;
  kind: string;
  paired: boolean;
  lastSeen?: string;
  active: boolean;
  expires: string;
  send: boolean;
  files: boolean;
  notifications: boolean;
};
export function PairedDevices({
  api,
}: {
  api: (body: object) => Promise<any>;
}) {
  const [rows, list] = useState<Device[]>(),
    [invite, set] = useState<{ id: string; code: string }>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [open, expand] = useState(false),
    [name, edit] = useState(""),
    [send, chat] = useState(true),
    [files, allow] = useState(false),
    [confirm, ask] = useState(""),
    [rename, select] = useState(""),
    [draft, type] = useState("");
  const seq = useRef(0);
  const refreshed = useRef(false);
  async function load(request: object = { op: "list" }, write = false) {
    const id = ++seq.current;
    if (write) wait(true);
    try {
      const result = await api({ op: "devices", request });
      if (id !== seq.current) return;
      if (result.code) {
        set(result);
        edit("");
        chat(true);
        allow(false);
      }
      const data = write
        ? await api({ op: "devices", request: { op: "list" } })
        : result;
      if (id !== seq.current) return;
      if (!Array.isArray(data.devices)) throw Error();
      list(data.devices);
      set((old) =>
        data.devices.some((d: Device) => !d.paired && d.id === old?.id)
          ? old
          : undefined,
      );
      fail("");
      if (write) {
        refreshed.current = true;
        ask("");
        select("");
      }
    } catch {
      if (id === seq.current)
        fail("Couldn’t refresh devices. Check access before trying again.");
    } finally {
      if (write) wait(false);
    }
  }
  useEffect(() => {
    if (!open || busy) {
      refreshed.current = false;
      return;
    }
    // A successful write already fetched the list. Resume polling after it.
    if (!refreshed.current) void load();
    refreshed.current = false;
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 10000);
    return () => clearInterval(timer);
  }, [open, busy]);
  const change = (op: string, fields: object = {}) =>
    void load({ op, ...fields }, true);
  return (
    <details
      className="devices"
      onToggle={(e) => {
        expand(e.currentTarget.open);
        ask("");
        select("");
      }}
    >
      <summary>Paired devices</summary>
      <div className="computer-care">
        <small>
          Pair through your private tunnel for 30 days of access to this bot’s
          recent chat. Pairing gives no desktop control.
        </small>
        {error && <small role="alert">{error}</small>}
        <fieldset disabled={busy}>
          {rows?.length === 0 && (
            <small>No paired devices or open invitations.</small>
          )}
          {rows?.map((d) => {
            const label = d.name || d.kind || "Device";
            return (
              <div
                key={d.id}
                className="care-box"
                role="group"
                aria-label={label + " " + d.id.slice(0, 6)}
              >
                <strong>
                  {d.paired ? label : d.name || "Invitation"} ·{" "}
                  {d.id.slice(0, 6)}
                </strong>
                {d.paired ? (
                  <>
                    <small>
                      {d.active ? "Recently active" : "Paired"}
                      {d.name && d.kind ? " · " + d.kind : ""}
                      {d.notifications ? " · Notifications registered" : ""}
                    </small>
                    <small>
                      Last seen{" "}
                      {d.lastSeen
                        ? new Date(d.lastSeen).toLocaleString()
                        : "unknown"}
                    </small>
                    {rename === d.id ? (
                      <div className="desk-tools">
                        <input
                          autoFocus
                          aria-label="Device name"
                          maxLength={60}
                          value={draft}
                          onChange={(e) => type(e.target.value)}
                        />
                        <button
                          disabled={!draft.trim()}
                          onClick={() =>
                            change("rename", { id: d.id, name: draft })
                          }
                        >
                          Save name
                        </button>
                        <button onClick={() => select("")}>Cancel</button>
                      </div>
                    ) : (
                      <button
                        onClick={() => {
                          type(label);
                          select(d.id);
                          ask("");
                        }}
                      >
                        Rename
                      </button>
                    )}
                    {(["send", "files"] as const).map((what) => (
                      <label key={what}>
                        <input
                          type="checkbox"
                          checked={d[what]}
                          onChange={(e) =>
                            change("allow", {
                              id: d.id,
                              what,
                              on: e.target.checked,
                            })
                          }
                        />
                        {what === "send"
                          ? "Send messages"
                          : "Review and save replies in Library"}
                      </label>
                    ))}
                  </>
                ) : (
                  <>
                    {invite?.id === d.id && <code>{invite.code}</code>}
                    <small>
                      Single use · {d.send ? "Chat" : "Read only"}
                      {d.files ? " · File reviews" : ""}
                    </small>
                  </>
                )}
                <small>Expires {new Date(d.expires).toLocaleString()}</small>
                {confirm === d.id ? (
                  <>
                    <small>
                      End access for {label}? Reconnecting requires a new code.
                    </small>
                    <div className="desk-tools">
                      <button autoFocus onClick={() => ask("")}>
                        Keep access
                      </button>
                      <button
                        className="care-danger"
                        onClick={() => change("revoke", { id: d.id })}
                      >
                        Confirm revoke
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    onClick={() => {
                      if (d.paired) {
                        ask(d.id);
                        select("");
                      } else change("cancel", { id: d.id });
                    }}
                  >
                    {d.paired ? "Revoke device…" : "Cancel invitation"}
                  </button>
                )}
              </div>
            );
          })}
          <div className="care-box">
            <strong>Pair a device</strong>
            <input
              aria-label="New device name"
              placeholder="Name (optional)"
              maxLength={60}
              value={name}
              onChange={(e) => edit(e.target.value)}
            />
            <label>
              <input
                type="checkbox"
                checked={send}
                onChange={(e) => chat(e.target.checked)}
              />
              Send messages
            </label>
            <label>
              <input
                type="checkbox"
                checked={files}
                onChange={(e) => allow(e.target.checked)}
              />
              Review and save replies as text files in Library
            </label>
            <small>
              A code lasts five minutes and replaces any open invitation.
            </small>
            <button onClick={() => change("invite", { name, send, files })}>
              Create pairing code
            </button>
          </div>
        </fieldset>
      </div>
    </details>
  );
}
