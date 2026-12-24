import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ConnectionError, Unreachable } from "./native.ts";

export type Personal = {
  token: string;
  org: string;
  project: string;
  user: string;
  name: string;
};
export type Credential = string | Personal;
export type Transport = (
  headers: Record<string, string>,
  path: string,
  body?: object,
  signal?: AbortSignal,
) => Promise<any>;
type Organization = { id: string; name: string };
type Pending = {
  attempt: string;
  id: string;
  code: string;
  verifier: string;
  expires: number;
  next: number;
  // Kept once received, because the browser approval may only be read once.
  token?: string;
  choice?: { token: string; organizations: Organization[] };
};
const invalid = () =>
  new ConnectionError(
    "Composio could not confirm this sign-in. Try again or use a project key.",
  );
const validId = (s: unknown): s is string =>
  typeof s === "string" && /^[-\w]{1,200}$/.test(s);

// Composio's CLI protocol, not a registered OAuth client. Never accept a
// browser-supplied session ID, verifier, key, project or consumer identity.
export class PersonalLogin {
  private pending?: Pending;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private send: Transport,
    private now = Date.now,
  ) {}
  cancel(attempt?: string) {
    if (attempt && this.pending?.attempt !== attempt) return;
    clearTimeout(this.timer);
    this.pending = undefined;
  }
  view() {
    const p = this.pending;
    if (!p || p.expires <= this.now()) return;
    return {
      attempt: p.attempt,
      code: p.code,
      url: "https://dashboard.composio.dev/?cliKey=" + p.id,
      organizations: p.choice?.organizations,
    };
  }
  async begin() {
    this.cancel();
    const verifier = randomBytes(32).toString("base64url");
    const data = await this.send({}, "/cli/create-session", {
      source: "Posse",
      scope: "user",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    const expires = Math.min(this.now() + 600000, Date.parse(data.expiresAt));
    if (
      data.status !== "pending" ||
      !validId(data.id) ||
      typeof data.code !== "string" ||
      !/^[- A-Za-z0-9]{1,48}$/.test(data.code) ||
      data.code_challenge_method !== "S256" ||
      !(expires > this.now())
    )
      throw invalid();
    const attempt = randomUUID();
    this.pending = {
      attempt,
      id: data.id,
      code: data.code,
      verifier,
      expires,
      next: this.now() + 5000,
    };
    this.timer = setTimeout(
      () => this.cancel(attempt),
      expires - this.now(),
    ).unref();
    return this.view()!;
  }
  async advance(attempt: string, org?: string): Promise<Personal | undefined> {
    const p = this.pending;
    if (!p || p.attempt !== attempt) throw invalid();
    const current = () => {
      if (this.pending !== p || p.expires <= this.now())
        throw new ConnectionError("Sign-in expired or cancelled. Start again.");
    };
    try {
      current();
      if (!p.choice) {
        if (org !== undefined) throw invalid();
        if (p.next > this.now()) return;
        p.next = this.now() + 5000;
        if (!p.token) {
          const data = await this.send(
            { "x-cli-session-secret": p.verifier },
            "/cli/get-session?id=" + p.id,
          );
          current();
          if (data.id !== p.id || data.code !== p.code) throw invalid();
          if (data.status === "pending") return;
          if (
            data.status !== "linked" ||
            typeof data.api_key !== "string" ||
            !/^uak_[\w.-]{10,500}$/.test(data.api_key)
          )
            throw invalid();
          p.token = data.api_key as string;
        }
        const token = p.token;
        const organizations: Organization[] = [];
        let cursor = "";
        do {
          const page = await this.send(
            { "x-user-api-key": token },
            "/org/list?limit=100" +
              (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
          );
          current();
          if (!Array.isArray(page.organizations) || !page.organizations.length)
            throw invalid();
          for (const item of page.organizations) {
            if (
              !validId(item.id) ||
              !item.id.startsWith("org_") ||
              typeof item.name !== "string" ||
              item.name.includes(token) ||
              organizations.length >= 1000
            )
              throw invalid();
            organizations.push({ id: item.id, name: item.name.slice(0, 100) });
          }
          cursor = page.next_cursor;
        } while (cursor);
        p.choice = { token, organizations };
        if (organizations.length !== 1) return;
        org = organizations[0].id;
      }
      if (!org) return;
      const { token, organizations } = p.choice;
      const selected = organizations.find((o) => o.id === org);
      if (!selected) throw invalid();
      const result = await this.send(
        { "x-user-api-key": token, "x-org-id": org },
        "/org/consumer/project/resolve",
        {},
      );
      current();
      if (
        result.org_id !== org ||
        !validId(result.project_nano_id) ||
        !result.project_nano_id.startsWith("proj_") ||
        typeof result.consumer_user_id !== "string" ||
        !/^[^\s\p{Cc}]{1,512}$/u.test(result.consumer_user_id) ||
        result.config?.consumer_experience_enabled === false ||
        (result.project_type && result.project_type !== "CONSUMER")
      )
        throw new ConnectionError(
          "Composio For You is unavailable for this organization. Try a project key.",
        );
      this.cancel(attempt);
      return {
        token,
        org,
        project: result.project_nano_id,
        user: result.consumer_user_id,
        name: selected.name,
      };
    } catch (error) {
      // A dropped connection says nothing about the sign-in, so keep waiting.
      if (error instanceof Unreachable && this.pending === p) {
        if (org) throw error;
        return;
      }
      this.cancel(attempt);
      throw error instanceof ConnectionError ? error : invalid();
    }
  }
}
