import { decodeBase64 } from "./base64.ts";
import { MailDraft } from "./mail-draft.tsx";
import type { Team } from "./presence.ts";
import { repeat } from "./repeat.ts";
import { unless } from "./thread.ts";
import { useEffect, useRef, useState } from "react";
import { Paperclip } from "lucide-react";
async function request(bot: string, data: object, route = "automation") {
  const res = await fetch("/" + route + "?conversation=" + bot, {
    method: "POST",
    headers: { authorization: "Bearer " + sessionStorage.workspace },
    body: JSON.stringify(data),
  });
  const body = await res.json();
  if (!res.ok)
    throw Error(
      body.error ??
        (res.status === 409
          ? "This changed, the address is in use, or a chat is busy. Refresh and retry."
          : res.status === 429
            ? "Daily limit reached."
            : "Check the details and try again."),
    );
  return body;
}
type Data = {
  sources: { kind: string; address?: string; sender?: string }[];
  pending: {
    id: string;
    kind: string;
    body: string;
    reply_to?: string;
    recipient?: string;
  }[];
};
// The plan being worked on, plus recent ones so their turns can show who helped.
export function useTeams(bot: string, latest?: string) {
  const [state, set] = useState<{
    bot: string;
    count: number;
    teams: Team[];
    remaining: number | null;
  }>();
  const [busy, lock] = useState(false),
    [error, fail] = useState("");
  const seq = useRef(0);
  async function refresh(recent = false) {
    if (!bot) return;
    const ticket = ++seq.current;
    try {
      const next = await request(bot, { op: "progress", recent });
      if (ticket !== seq.current) return;
      set((old) =>
        unless<typeof old>({
          ...next,
          bot,
          teams: [
            ...next.teams,
            ...(old?.bot === bot ? old.teams : []).filter(
              (t) => !next.teams.some((n: Team) => n.id === t.id),
            ),
          ],
        })(old),
      );
      fail("");
    } catch {
      if (ticket === seq.current) fail("Couldn’t load team progress.");
    }
  }
  useEffect(() => {
    fail("");
    void refresh(true);
    const stop = repeat(refresh, 3000, Infinity);
    return () => {
      stop();
      seq.current++;
    };
  }, [bot, latest]);
  async function act(input: object) {
    lock(true);
    fail("");
    let problem = "";
    try {
      await request(bot, input);
    } catch (e) {
      problem = (e as Error).message;
    }
    await refresh();
    if (problem) fail(problem);
    lock(false);
    return !problem;
  }
  const current = state?.bot === bot ? state : undefined;
  return {
    teams: current?.teams ?? [],
    count: current?.count ?? 0,
    remaining: current ? current.remaining : 0,
    act,
    busy,
    error,
  };
}
const lost = "Reconnect to your workspace.";
export function Work({ bot }: { bot: string }) {
  const [data, set] = useState<Data>(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [kind, select] = useState("mail"),
    [key, secret] = useState(""),
    [address, to] = useState(""),
    [sender, from] = useState("");
  const sequence = useRef(0);
  const refresh = async () => {
    const current = ++sequence.current;
    try {
      const updated = await request(bot, { op: "list" });
      if (current !== sequence.current) return;
      set(updated);
      fail((old) => (old === lost ? "" : old));
    } catch {
      if (current === sequence.current) fail(lost);
    }
  };
  useEffect(() => {
    void refresh();
    const stop = repeat(refresh, 3000, Infinity);
    return () => {
      sequence.current++;
      stop();
    };
  }, [bot]);
  const act = async (input: object) => {
    lock(true);
    fail("");
    try {
      const result = await request(bot, input);
      secret(result.key ?? "");
      await refresh();
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  };
  if (!data) return <small>{error || "Connecting…"}</small>;
  return (
    <div className="work">
      <small>
        Incoming messages stay here until you approve a summary. Treat their
        contents as untrusted. No replies are sent.
      </small>
      {data.pending.length === 0 && <p>No messages waiting</p>}
      {data.pending.map((n) => (
        <article key={n.id}>
          <small>{n.kind === "mail" ? "Email" : "Webhook"}</small>
          <p>{n.body}</p>
          {n.kind === "mail" && n.reply_to && n.recipient && (
            <MailDraft address={n.recipient} to={n.reply_to} />
          )}
          <div>
            <button
              disabled={busy}
              onClick={() => void act({ op: "dismiss", id: n.id })}
            >
              Dismiss
            </button>
            <button
              className="white"
              disabled={busy}
              onClick={() => void act({ op: "review", id: n.id })}
            >
              Summarize in chat
            </button>
          </div>
        </article>
      ))}
      <details>
        <summary>Manage incoming messages</summary>
        {data.sources.map((s) => (
          <div key={s.kind}>
            <small>
              {s.address ?? "Webhook"} {s.sender && "from " + s.sender}
            </small>
            <button
              disabled={busy}
              onClick={() => void act({ op: "disable", kind: s.kind })}
            >
              Disable
            </button>
          </div>
        ))}
        <select
          aria-label="Source"
          disabled={busy}
          value={kind}
          onChange={(e) => {
            select(e.target.value);
            secret("");
          }}
        >
          <option value="mail">Existing email address</option>
          <option value="webhook">Webhook</option>
        </select>
        {kind === "mail" && (
          <>
            <input
              aria-label="Bot address"
              placeholder="Bot address"
              value={address}
              onChange={(e) => to(e.target.value)}
            />
            <input
              aria-label="Allowed sender"
              placeholder="Allowed sender"
              value={sender}
              onChange={(e) => from(e.target.value)}
            />
          </>
        )}
        <p>
          Connect your own trusted forwarding service. New keys replace the
          previous key for this source.
        </p>
        <button
          disabled={busy}
          onClick={() =>
            void act({
              op: "configure",
              kind,
              address: address.trim().toLowerCase(),
              sender: sender.trim().toLowerCase(),
            })
          }
        >
          {data.sources.some((s) => s.kind === kind)
            ? "Replace signing key"
            : "Create signing key"}
        </button>
        {key && (
          <>
            <p>Save this secret now. It won’t be shown again.</p>
            <code>
              {location.origin}/receive?conversation={bot}&amp;kind={kind}
            </code>
            <code>{key}</code>
          </>
        )}
      </details>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
type Box = { running: boolean; files: string[] };
export function Sandbox({ bot }: { bot: string }) {
  const [box, set] = useState<Box>(),
    [log, write] = useState(""),
    [command, type] = useState(""),
    [name, file] = useState(""),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [confirm, ask] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  async function send(op: string, fields: Record<string, string> = {}) {
    lock(true);
    fail("");
    ask(false);
    try {
      const result = await request(bot, { op, ...fields }, "sandbox");
      if (op === "download") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([decodeBase64(result.data)]));
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        return;
      }
      set(result);
      if (op === "reset") write("");
      if (result.code !== undefined) {
        write((old) =>
          (
            old +
            "$ " +
            (op === "run" ? fields.command : "Install " + fields.name) +
            "\n" +
            result.output +
            "\nExit " +
            result.code +
            "\n"
          ).slice(-65000),
        );
        if (op === "run")
          type((current) => (current === fields.command ? "" : current));
      }
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void send("status");
  }, [bot]);
  return (
    <div className="work">
      <small>
        Private Linux container · No network · Only selected copies are mounted.
        Commands run in /work for up to 10 seconds. Reset or VM shutdown erases
        work and installed packages.
      </small>
      {box?.running ? (
        <>
          <pre aria-live="polite">{log || "Ready in /work"}</pre>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send("run", { command });
            }}
          >
            <input
              aria-label="Command"
              placeholder="Enter a shell command"
              maxLength={4000}
              value={command}
              onChange={(e) => type(e.target.value)}
            />
            <button className="white" disabled={busy || !command.trim()}>
              Run
            </button>
          </form>
          <div>
            <button disabled={busy} onClick={() => picker.current?.click()}>
              <Paperclip />
              Mount file
            </button>
            <small>Read-only · 1 MiB per file</small>
          </div>
          <input
            hidden
            ref={picker}
            type="file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (
                f.size > 1048576 ||
                !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(f.name)
              )
                return fail(
                  "Use a file up to 1 MiB with a simple name without spaces.",
                );
              const reader = new FileReader();
              reader.onload = () =>
                void send("upload", {
                  name: f.name,
                  data: String(reader.result).split(",")[1],
                });
              reader.readAsDataURL(f);
            }}
          />
          {box.files.map((f) => (
            <div key={f}>
              <code>/input/{f}</code>
              {f.endsWith(".deb") && (
                <button
                  disabled={busy}
                  onClick={() => void send("install", { name: f })}
                >
                  Install locally
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => void send("unmount", { name: f })}
              >
                Unmount
              </button>
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send("download", { name });
            }}
          >
            <input
              placeholder="File name in /work"
              value={name}
              onChange={(e) => file(e.target.value)}
            />
            <button disabled={busy || !name}>Download</button>
          </form>
        </>
      ) : (
        <button
          className="white"
          disabled={busy}
          onClick={() => void send("start")}
        >
          Start sandbox
        </button>
      )}
      {(box?.running || !!box?.files.length) && (
        <button
          disabled={busy}
          onClick={() => (confirm ? void send("reset") : ask(true))}
        >
          {confirm ? "Erase work and mounts" : "Reset sandbox"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
