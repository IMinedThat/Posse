import { official } from "./official.ts";

// What someone typed or pasted for a server of their own, and what to change if
// Posse can't use it. The page asks this before anything goes out. `endpoint`
// in remote.ts still decides, and also looks at where the name leads.
export type Address = {
  // Only there when it can be tried.
  url?: string;
  host?: string;
  problem?: string;
  // Worth knowing, but no reason to stop.
  note?: string;
  // The same service is in the library, with its own sign-in.
  known?: string;
};
const command =
  /^(?:\$\s*)?(?:sudo\s+)?(?:npx|npm|pnpm|yarn|bunx?|deno|uvx?|uv|pipx?|python3?|node|docker|podman|sh|bash|zsh|curl|wget|brew|claude|codex)\s/i;
const never =
  "That starts a program. Posse never runs programs to connect. Ask the publisher for an HTTPS address.";

// The settings many publishers hand out: {"mcpServers":{"name":{"url":"…"}}}.
// Only the address is taken. Keys in there are never read.
function fromSettings(raw: string): Address | string {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    return {
      problem: "These settings are incomplete. Paste just the address.",
    };
  }
  const group = data?.mcpServers ?? data?.servers ?? data;
  const servers =
    typeof group?.url === "string" || group?.command
      ? [group]
      : Object.values(group ?? {}).filter((x) => x && typeof x === "object");
  if (servers.length > 1)
    return { problem: "There are several servers in here. Add one at a time." };
  const [server] = servers as any[];
  if (server?.command) return { problem: never };
  return typeof server?.url === "string"
    ? server.url
    : { problem: "There is no address in these settings." };
}
export function readAddress(typed: string): Address {
  let raw = typed.trim();
  let note: string | undefined;
  if (!raw) return {};
  if (raw.startsWith("{")) {
    const found = fromSettings(raw);
    if (typeof found !== "string") return found;
    raw = found.trim();
    note =
      "Posse took only the address. If it needs a token, enter that in its own box.";
  }
  if (command.test(raw)) return { problem: never };
  if (/[\s\\\x00-\x1f]/.test(raw))
    return { problem: "An address has no spaces in it." };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = "https://" + raw;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { problem: "This isn’t a complete address yet." };
  }
  const host = u.hostname;
  if (u.protocol !== "https:")
    return { problem: "Use an address that starts with https://." };
  if (u.username || u.password)
    return {
      problem:
        "There is a sign-in inside this address. Take it out and use the token box.",
    };
  if (
    /^[\d.]+$/.test(host) ||
    host.startsWith("[") ||
    host === "localhost" ||
    /\.(?:local|localhost|internal|lan|home\.arpa)$/.test(host)
  )
    return {
      problem:
        "Posse only connects to public servers here, not to this computer or your network.",
    };
  if (
    !host.includes(".") ||
    host
      .split(".")
      .some((part) => !part || part.length > 63 || /^-|-$/.test(part))
  )
    return { problem: "This isn’t a complete address yet." };
  if (!/^[a-z0-9.-]+$/.test(host))
    return { problem: "This server name has characters Posse can’t use." };
  if (u.port) return { problem: "Take the port number out of the address." };
  if (u.search || raw.includes("?"))
    return {
      problem:
        "Take out everything from the “?” on. Keys belong in the token box.",
    };
  if (u.hash || raw.includes("#"))
    return { problem: "Take out everything from the “#” on." };
  if (u.href.length > 400) return { problem: "This address is too long." };
  const known =
    official.find((e) => e.url === u.href)?.name ??
    official.find(
      (e) =>
        new URL(e.url).hostname === host &&
        // Google's addresses answer to more than one service.
        e.account?.method !== "google",
    )?.name;
  if (host.split(".").some((part) => part.startsWith("xn--")))
    note = `This name uses letters from another alphabet. Its real name is ${host}. Check that it’s the server you mean.`;
  else if (
    u.pathname
      .split("/")
      .some((p) => p.length > 23 && /\d/.test(p) && /[a-z]/i.test(p))
  )
    note =
      "This address seems to contain a private key. Posse shows it wherever this connector appears.";
  return {
    url: u.href,
    host,
    ...(note && { note }),
    ...(known && { known }),
  };
}
