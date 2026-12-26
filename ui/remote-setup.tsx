import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Server } from "lucide-react";
import "./remote-setup.css";

// Only the origin crosses from the local workspace into the browser. In
// particular, never accept a launcher link (even one with an empty fragment).
export function serverOrigin(value: string) {
  const raw = value.trim();
  if (!/^https:\/\/[a-z\d.-]+(?::\d{1,5})?\/?$/i.test(raw)) return;
  try {
    const url = new URL(raw);
    if (
      url.hostname !== raw.slice(8).split(/[/:]/)[0].toLowerCase() ||
      url.port === "0" ||
      url.hostname.startsWith("xn--") ||
      url.hostname.includes(".xn--") ||
      !url.hostname
        .split(".")
        .every((part) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part))
    )
      return;
    return url.origin;
  } catch {
    return;
  }
}

export function RemoteSetup({ onBack }: { onBack: () => void }) {
  const [address, edit] = useState("");
  const [target, review] = useState("");
  const [issue, warn] = useState("");
  const [busy, opening] = useState(false);
  const [opened, sent] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (target) title.current?.focus();
    return () => pending.current?.abort();
  }, [target, opened]);
  async function launch() {
    if (!target || pending.current) return;
    const url = target + "/?owner=1";
    warn("");
    if (!document.documentElement.classList.contains("desktop")) {
      window.open(url, "_blank", "noopener,noreferrer");
      sent(true);
      return;
    }
    const request = (pending.current = new AbortController());
    opening(true);
    const timer = setTimeout(() => request.abort(), 10000);
    try {
      const response = await fetch("/open?conversation=main", {
        method: "POST",
        redirect: "error",
        mode: "same-origin",
        headers: { authorization: "Bearer " + sessionStorage.workspace },
        body: JSON.stringify({ url }),
        signal: request.signal,
      });
      if (!response.ok || !(await response.json()).opened) throw Error();
      if (!request.signal.aborted) sent(true);
    } catch {
      warn(
        "Couldn’t open the browser. Try again or open " + url + " yourself.",
      );
    } finally {
      clearTimeout(timer);
      pending.current = null;
      opening(false);
    }
  }
  return (
    <section className="remote-setup" aria-label="Connect to a Posse server">
      <div>
        <button
          type="button"
          onClick={() => {
            if (target && !opened && !busy) {
              review("");
              warn("");
            } else {
              pending.current?.abort();
              onBack();
            }
          }}
        >
          <ArrowLeft size={16} /> {opened ? "Back to this Mac" : "Back"}
        </button>
        <Server aria-hidden size={32} strokeWidth={1.5} />
        <h1 ref={title} tabIndex={-1}>
          {opened
            ? "Continue in your browser"
            : target
              ? "Check the server address"
              : "Connect to your server"}
        </h1>
        {!target ? (
          <>
            <p>
              Posse runs there, even when this Mac sleeps. Your local chats and
              accounts stay here.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const origin = serverOrigin(address);
                if (!origin)
                  return warn(
                    "Use an HTTPS address with just the server name and optional port. Leave out paths, codes and passwords.",
                  );
                review(origin);
                warn("");
              }}
            >
              <label>
                Server address
                <input
                  required
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="url"
                  placeholder="https://posse.example.net:8443"
                  value={address}
                  onChange={(e) => {
                    edit(e.target.value);
                    warn("");
                  }}
                />
              </label>
              <button className="remote-go">Continue</button>
            </form>
            <details>
              <summary>Set up a Mac mini or Linux server</summary>
              <p>
                Use a dedicated Debian 13 machine or VM. On a Mac mini, run
                Debian in a VM and keep the Mac awake. The Mac app alone can
                share one bot.
              </p>
              <ol>
                <li>
                  In a trusted Posse source folder on Debian, run{" "}
                  <code>sudo ./posse install --install-deps</code>.
                </li>
                <li>
                  Follow “Private HTTPS” in <code>deploy/remote-setup.md</code>{" "}
                  to set up a private address and trusted certificate. Keep the
                  server ports off the public internet.
                </li>
                <li>
                  Enter that address above. Run <code>sudo ./posse login</code>{" "}
                  on the server when prompted.
                </li>
              </ol>
              <p>
                An existing Oracle Cloud VM can run Debian too. Check costs
                first. Posse doesn’t create a VM.
              </p>
            </details>
          </>
        ) : (
          <>
            <strong dir="ltr">{target}</strong>
            <p>
              {opened
                ? "If the page didn’t load, check your private network and the server, then try again. A certificate warning means you should stop."
                : "Open only a server you control. Check this address again in the browser before entering a code."}
            </p>
            <p>
              Run <code>./posse login</code> on the server. Enter the one-time
              owner code in your browser within five minutes.
            </p>
            <button className="remote-go" disabled={busy} onClick={launch}>
              {busy ? "Opening…" : opened ? "Open again" : "Open in browser"}{" "}
              <ArrowUpRight size={17} />
            </button>
            {opened && (
              <p>
                Sign out in the browser’s account menu before switching servers.
                Returning here leaves that tab signed in.
              </p>
            )}
          </>
        )}
        {issue && <p role="alert">{issue}</p>}
      </div>
    </section>
  );
}
