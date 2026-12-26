import { useEffect, useRef, useState } from "react";
import "./remote-setup.css";

export function RemoteLogin() {
  const [code, edit] = useState("");
  const [issue, warn] = useState("");
  const [busy, wait] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function login() {
    if (request.current) return;
    const token = code.trim();
    edit("");
    if (!/^owner-[\w-]{32}$/.test(token))
      return warn(
        "Use the owner code from ./posse login. A bot pairing code opens only one chat.",
      );
    const attempt = (request.current = new AbortController());
    const timer = setTimeout(() => attempt.abort(), 12000);
    wait(true);
    warn("");
    try {
      const response = await fetch("/owner-login", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        mode: "same-origin",
        headers: { authorization: "Bearer " + token },
        body: "{}",
        signal: attempt.signal,
      });
      if (response.status === 401)
        return warn(
          "That code didn’t work. Run ./posse login again for a new code.",
        );
      if (!response.ok) throw Error();
      const { owner } = await response.json();
      if (typeof owner !== "string" || !/^[a-f0-9]{64}$/.test(owner))
        throw Error();
      if (attempt.signal.aborted) return;
      sessionStorage.webOwner = "1";
      sessionStorage.workspace = owner;
      location.reload();
    } catch {
      if (request.current === attempt)
        warn(
          "Couldn’t reach Posse. Check the server and your private network, then try a fresh code.",
        );
    } finally {
      clearTimeout(timer);
      if (request.current === attempt) {
        request.current = null;
        wait(false);
      }
    }
  }
  return (
    <section className="remote-setup" aria-label="Server sign-in">
      <div>
        <h1>Open your workspace</h1>
        <strong dir="ltr">{location.origin}</strong>
        <p>
          Check that this is your server. In its Posse folder, run{" "}
          <code>./posse login</code> and enter the code within five minutes.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void login();
          }}
        >
          <label>
            Owner code
            <input
              type="password"
              autoComplete="off"
              required
              disabled={busy}
              autoFocus
              value={code}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <button className="remote-go" disabled={busy}>
            {busy ? "Connecting…" : "Open workspace"}
          </button>
        </form>
        {busy && (
          <button
            onClick={() => {
              request.current?.abort();
              request.current = null;
              wait(false);
              warn("Cancelled. Get a fresh code before trying again.");
            }}
          >
            Cancel
          </button>
        )}
        {issue && <p role="alert">{issue}</p>}
        <p>
          This tab gets full access for 24 hours. Sign out from the account menu
          when you’re done.
        </p>
      </div>
    </section>
  );
}
