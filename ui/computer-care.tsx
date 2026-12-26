import { useEffect, useState, useRef } from "react";
import "./computer-care.css";

type Copy = {
  id: string;
  name: string;
  created: number;
  size: number;
  auto: boolean;
};
type Info = {
  exists: boolean;
  size?: number;
  snapshots: Copy[];
  about: {
    system?: string;
    browser?: string;
    free: number;
    updates?: {
      checked: number;
      count: number;
      security: number;
      browser: boolean;
    };
  };
  last?: { text: string; at: number; ok: boolean };
};
const size = (n: number) =>
  new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n) + " bytes";
const actions = {
  restart: ["Restart desktop", "Close all Linux apps and reopen the desktop."],
  shutdown: [
    "Shut down desktop",
    "Close all Linux apps. Open the viewer and choose Start desktop to return.",
  ],
  restore: [
    "Restore snapshot",
    "Replace private files and logins with this copy. Posse saves the current profile first.",
  ],
  reset: [
    "Reset profile",
    "Start with an empty private profile. Posse saves the current profile first.",
  ],
  erase: [
    "Erase profile",
    "Permanently remove this bot’s private Linux files, logins and every snapshot. This cannot be undone.",
  ],
  delete: [
    "Delete snapshot",
    "Permanently remove this saved copy. This cannot be undone.",
  ],
};
type Choice = keyof typeof actions;
type Question = {
  action: Choice;
  generation: string;
  copy?: Copy;
  ticket?: string;
  word?: string;
};
export function ComputerCare({
  bot,
  generation,
  off,
  locked,
  supported,
  power,
}: {
  bot: string;
  generation: string;
  off: boolean;
  locked: boolean;
  supported: boolean;
  power: (op: string) => Promise<void>;
}) {
  const [open, expand] = useState(false),
    [info, set] = useState<Info>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(""),
    [name, edit] = useState(""),
    [typed, type] = useState(""),
    [question, ask] = useState<Question>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function request(op: string, fields: object = {}) {
    const response = await fetch(
      "/computer?conversation=" + encodeURIComponent(bot),
      {
        method: "POST",
        headers: { authorization: "Bearer " + sessionStorage.workspace },
        body: JSON.stringify({ op, generation, ...fields }),
      },
    );
    const value = await response.json();
    if (!response.ok)
      throw Error(value.error || "Check this computer and try again.");
    return value;
  }
  async function run(label: string, fn: () => Promise<void>) {
    wait(label);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Reconnect and try again.");
    } finally {
      wait("");
    }
  }
  function refresh() {
    void run("Reading profile…", async () => set(await request("care")));
  }
  useEffect(() => {
    ask(undefined);
    type("");
    if (open && supported && !locked && !busy) refresh();
  }, [open, generation, locked, supported]);
  async function begin(op: string, fields: object) {
    let result = await request(op, fields);
    while (result.working) {
      wait(result.working.text);
      await new Promise((resolve) => setTimeout(resolve, 900));
      if (!mounted.current) return;
      result = await request("careState");
    }
    set(await request("care"));
    if (result.last?.ok) edit("");
  }
  function choose(action: Choice, copy?: Copy) {
    type("");
    void run("Checking…", async () => {
      const ticket =
        action === "shutdown" || action === "restart"
          ? {}
          : await request("careAsk", { care: action, id: copy?.id });
      ask({ action, generation, copy, ...ticket });
    });
  }
  const updates = info?.about.updates;
  const q = question?.generation === generation ? question : undefined;
  return (
    <details onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>Linux desktop{supported ? " & snapshots" : ""}</summary>
      <div className="computer-care">
        <small>
          Only this bot’s private Linux desktop. Your Mac, chats, shared files
          and paired devices stay separate.
        </small>
        {busy && <small role="status">{busy}</small>}
        {error && <small role="alert">{error}</small>}
        {locked && !busy && (
          <small>
            Finish the task and return control before making changes.
          </small>
        )}
        <fieldset disabled={locked || !!busy}>
          {q ? (
            <div
              className="care-box"
              role="group"
              aria-label={actions[q.action][0]}
            >
              <strong>
                {actions[q.action][0]}
                {q.copy ? " · " + q.copy.name : ""}?
              </strong>
              <small>
                {actions[q.action][1]}
                {q.action !== "delete" && !off
                  ? " Save your work first. Unsaved changes will be lost."
                  : ""}
              </small>
              {q.word && (
                <label>
                  Type {q.word} to confirm
                  <input
                    autoComplete="off"
                    value={typed}
                    onChange={(e) => type(e.target.value)}
                  />
                </label>
              )}
              <div className="desk-tools">
                <button type="button" autoFocus onClick={() => ask(undefined)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="care-danger"
                  disabled={!!q.word && typed !== q.word}
                  onClick={() =>
                    void run("Applying…", async () => {
                      ask(undefined);
                      if (q.ticket)
                        await begin("careDo", { ticket: q.ticket, typed });
                      else await power(q.action);
                    })
                  }
                >
                  {actions[q.action][0]}
                </button>
              </div>
            </div>
          ) : (
            <>
              {!off && (
                <div className="desk-tools">
                  <button onClick={() => choose("restart")}>
                    Restart desktop…
                  </button>
                  <button onClick={() => choose("shutdown")}>
                    Shut down desktop…
                  </button>
                </div>
              )}
              {supported && (
                <>
                  <div className="desk-tools">
                    <button onClick={refresh}>Refresh</button>
                    <button
                      onClick={() =>
                        void run("Checking Linux packages…", async () =>
                          set(await request("careUpdates")),
                        )
                      }
                    >
                      Check for updates
                    </button>
                  </div>
                  {info && (
                    <>
                      <div className="care-box">
                        <strong>
                          {info.about.system || "Linux"}
                          {info.about.browser &&
                            " · Chromium " + info.about.browser}
                        </strong>
                        <small>
                          {size(info.about.free)} free in Linux
                          {info.size !== undefined &&
                            " · " + size(info.size) + " in this profile"}
                        </small>
                        <small>
                          {updates
                            ? new Date(updates.checked).toLocaleString() +
                              " · " +
                              updates.count +
                              " package updates, including " +
                              updates.security +
                              " security updates" +
                              (updates.browser
                                ? " · Chromium update available"
                                : "")
                            : "Updates haven’t been checked."}{" "}
                          Checking installs nothing.
                        </small>
                      </div>
                      {info.last && (
                        <small role={info.last.ok ? "status" : "alert"}>
                          {new Date(info.last.at).toLocaleString()} ·{" "}
                          {info.last.text}
                        </small>
                      )}
                      {info.exists && (
                        <>
                          <strong>
                            Snapshots ·{" "}
                            {info.snapshots.filter((c) => !c.auto).length} of 5
                          </strong>
                          <small>
                            Copies stay in Linux and include saved logins.
                            Caches are excluded. The two latest automatic copies
                            are kept separately. Saving closes apps, so save
                            your work first.
                          </small>
                          <div className="desk-tools">
                            <input
                              aria-label="Snapshot name"
                              placeholder="Snapshot name"
                              maxLength={60}
                              value={name}
                              onChange={(e) => edit(e.target.value)}
                            />
                            <button
                              disabled={
                                !name.trim() ||
                                info.snapshots.filter((c) => !c.auto).length >=
                                  5
                              }
                              onClick={() =>
                                void run("Saving…", () =>
                                  begin("careSave", { name }),
                                )
                              }
                            >
                              Save snapshot
                            </button>
                          </div>
                          {info.snapshots.map((c) => (
                            <div key={c.id} className="care-box">
                              <strong>{c.name}</strong>
                              <small>
                                {c.auto ? "Automatic · " : ""}
                                {new Date(c.created).toLocaleString()} ·{" "}
                                {size(c.size)}
                              </small>
                              <div className="desk-tools">
                                <button onClick={() => choose("restore", c)}>
                                  Restore…
                                </button>
                                <button onClick={() => choose("delete", c)}>
                                  Delete…
                                </button>
                              </div>
                            </div>
                          ))}
                          <div className="desk-tools">
                            <button onClick={() => choose("reset")}>
                              Reset profile…
                            </button>
                            <button
                              className="care-danger"
                              onClick={() => choose("erase")}
                            >
                              Erase profile…
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  )}
                </>
              )}
            </>
          )}
        </fieldset>
      </div>
    </details>
  );
}
