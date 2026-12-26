import {
  accessToken,
  beginLogin,
  cancelLogin,
  endLogin,
  loginState,
} from "./chatgpt-login.ts";
import {
  codexModels,
  codexSignedIn,
  codexSignout,
  codexTurn,
} from "./codex-login.ts";
import { refusedWith, ReplyError } from "./endings.ts";
import { Catalog, CatalogError } from "./providers.ts";
import {
  openaiMessage,
  replyTime,
  type Extras,
  type Message,
  type Usage,
} from "./inference.ts";
import { openPage } from "./pages.ts";
import { use } from "./relay.ts";
import { doingWith, type Step } from "./steps.ts";

// A ChatGPT plan answers through OpenAI's own service for apps. A sign-in from
// before that ran through Codex. It keeps working until the person continues
// with ChatGPT.
const testing = () => process.env.TEST_WORKSPACE === "1";
// Checks run against a stand-in on this computer, never a real plan.
export const standIn = () =>
  (testing() &&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.TEST_PLAN ?? "") &&
    process.env.TEST_PLAN) ||
  undefined;
export async function chatgptStatus() {
  if (standIn())
    return {
      subscription: true,
      codex: false,
      signing: false,
      chatgptNote: "",
    };
  const { direct, signing, trouble } = await loginState();
  const codex = !direct && (await codexSignedIn());
  return {
    subscription: direct || codex,
    codex,
    signing,
    chatgptNote: trouble,
  };
}
export async function chatgptSignin(origin: string) {
  if (process.platform !== "darwin" || testing()) return 400;
  try {
    if (await openPage(await beginLogin(origin))) return 202;
  } catch {}
  cancelLogin("Your browser didn’t open. Try again.");
  return 503;
}
export function chatgptCancel() {
  cancelLogin();
  return 200;
}
export async function chatgptSignout() {
  try {
    await endLogin();
    await codexSignout();
    return 200;
  } catch {
    return 503;
  }
}
export async function manageUsage() {
  if (process.platform !== "darwin" || testing()) return 400;
  return (await openPage("https://chatgpt.com/settings/usage")) ? 200 : 503;
}

// One request with the person's pass. A pass can end early, so a refused one
// is renewed once.
async function ask(path: string, signal: AbortSignal, body?: object) {
  const place = standIn();
  let token = place ? "stand-in" : await accessToken();
  for (let again = true; ; again = false) {
    const response = await fetch(
      (place ?? "https://api.openai.com") + "/v1" + path,
      {
        method: body ? "POST" : "GET",
        redirect: "error",
        signal,
        headers: {
          authorization: "Bearer " + token,
          ...(body && { "content-type": "application/json" }),
        },
        body: body && JSON.stringify(body),
      },
    );
    if (response.status !== 401 || !again || place) return response;
    await response.body?.cancel().catch(() => {});
    token = await accessToken(token);
  }
}
type Problem = { code?: string; param?: string };
function problem(error?: Problem | null, status?: number) {
  const code = error?.code ?? "";
  if (/(?:usage|rate)_limit_exceeded$/.test(code) || status === 429)
    return new ReplyError(
      "limit",
      "You’ve reached a limit on your ChatGPT plan, or the one set for Posse. See Manage usage in Settings, under Accounts.",
    );
  if (code === "subscription_sharing_user_not_eligible")
    return new ReplyError(
      "signin",
      "OpenAI doesn’t let this ChatGPT account use its plan in other apps. Choose another connection.",
    );
  if (
    code === "model_not_found" ||
    (code === "subscription_sharing_unsupported_capability" &&
      error?.param === "model")
  )
    return new ReplyError(
      "model",
      "Your ChatGPT plan doesn’t offer this model. Choose another from the model menu.",
    );
  // Chosen on purpose, so it is never dropped without a word.
  if (
    /access_program/.test(code) ||
    error?.param?.startsWith("access_programs")
  )
    return new ReplyError(
      "model",
      "OpenAI didn’t allow that Cyber access level with this model. Choose Standard or another model from the model menu.",
    );
  if (error?.param?.startsWith("input"))
    return new ReplyError(
      "model",
      "This model couldn’t open what you attached. Choose another model, or paste the text instead.",
    );
  if (status === 401)
    return new ReplyError(
      "signin",
      "ChatGPT didn’t accept the sign-in. Sign in again in Settings, under Accounts, then resend.",
    );
  if (status === 403)
    return new ReplyError(
      "signin",
      "OpenAI didn’t allow this request. Check Posse under Manage usage in Settings, Accounts.",
    );
  const { reason } = refusedWith(status);
  if (reason === "busy" || /^server_error$|_unavailable$/.test(code))
    return new ReplyError(
      "busy",
      "ChatGPT isn’t answering right now. Try again in a moment.",
    );
  return new ReplyError(reason);
}
// An idle read can outlive fetch's abort handler. Cancelling the reader
// wakes it immediately, even if the provider never finishes closing.
async function* chunks(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  let closed = false;
  const cancel = () => {
    closed = true;
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) {
        closed = true;
        return;
      }
      yield value;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!closed) cancel();
    reader.releaseLock();
  }
}
async function* events(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of chunks(body, signal)) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split("\n");
    rest = lines.pop()!;
    // Each write becomes a transaction. Join only adjacent words already
    // here, never waiting for another read or moving text past a step.
    let pending;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      let event;
      try {
        event = JSON.parse(line.slice(5));
      } catch {}
      const text =
        event?.type === "response.output_text.delta" &&
        typeof event.item_id === "string" &&
        event.item_id &&
        typeof event.delta === "string" &&
        event.delta &&
        !/[\0\uD800-\uDFFF]/u.test(event.delta);
      if (
        text &&
        pending &&
        pending.item_id === event.item_id &&
        pending.output_index === event.output_index &&
        pending.content_index === event.content_index &&
        pending.delta.length + event.delta.length <= 2048
      ) {
        pending.delta += event.delta;
        continue;
      }
      if (pending) yield pending;
      pending = text ? event : undefined;
      if (!text && event !== undefined) yield event;
    }
    if (pending) yield pending;
  }
}
// What a search of the plan's own was about. The kinds are described at
// developers.openai.com/api/docs/guides/tools-web-search.
function looked({
  status,
  action,
}: {
  status?: string;
  action?: Record<string, any>;
}): Partial<Step> {
  const { type, query, queries = [query], pattern, url } = action ?? {};
  const words = (type === "search" ? queries : [pattern, url])
    .filter((x: unknown) => typeof x === "string" && x)
    .join(" · ");
  return {
    title:
      type === "open_page"
        ? "Open a page"
        : type === "find_in_page"
          ? "Look in a page"
          : "Search the web",
    ...(words && { asked: [["", words]] }),
    state: status === "failed" ? "failed" : "done",
  };
}
// What a model or its workspace turned down, so it isn't offered again.
const refused = new Map<string, Set<"web" | "tools" | "effort">>();
const longest = 12;
export async function chatgptTurn(
  model: string,
  messages: Message[],
  signal: AbortSignal,
  write: (part: string) => void,
  {
    tools = [],
    web,
    quick,
    effort,
    cyber,
    doing = () => {},
    look,
    outside,
    closed,
    enough,
    within = replyTime,
  }: Extras = {},
) {
  if (!standIn() && !(await loginState()).direct)
    return codexTurn(model, messages, signal, write);
  const limit = AbortSignal.any([signal, AbortSignal.timeout(within)]);
  const without = refused.get(model) ?? new Set();
  refused.set(model, without);
  const input: object[] = messages
    .filter((m) => m.role !== "system")
    .map(openaiMessage);
  const total: Usage = { input: 0, output: 0, cached: 0 };
  let text = "",
    aside = "",
    round = 0,
    // Where the last words came from. A new place starts a new paragraph.
    place = "";
  const say = (from: string, part: string) => {
    if (text && place !== from && !/\n\s*$/.test(text)) part = "\n\n" + part;
    place = from;
    text += part;
    write(part);
  };
  // Each pass is one request. The plan keeps nothing in between, so whatever
  // the model asked for and found goes along with the next one.
  for (;;) {
    const offered = [
      ...(web && !closed?.() && !without.has("web")
        ? [{ type: "web_search" }]
        : []),
      ...(tools.length && !without.has("tools")
        ? [
            {
              type: "namespace",
              name: "posse",
              description:
                "Tools enabled for this bot. Follow each tool’s limits.",
              tools: tools.map(({ name, description, parameters }) => ({
                type: "function",
                name,
                description,
                parameters,
              })),
            },
          ]
        : []),
    ];
    const response = await ask("/responses", limit, {
      model,
      instructions: messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n\n"),
      input,
      store: false,
      stream: true,
      ...(offered.length && {
        tools: offered,
        ...(round >= longest && { tool_choice: "none" }),
      }),
      ...((quick || effort) &&
        !without.has("effort") && {
          reasoning: { effort: quick ? "low" : effort },
        }),
      ...(cyber && { access_programs: { cyber } }),
    });
    if (!response.ok || !response.body) {
      const { error } = await response.json().catch(() => ({}));
      const about = String(error?.param ?? "");
      const part = about.startsWith("reasoning")
        ? "effort"
        : !about.startsWith("tool")
          ? undefined
          : offered[Number(/\d+/.exec(about)?.[0] ?? 0)]?.type === "web_search"
            ? "web"
            : "tools";
      // Not every model or workspace allows everything. Answer without it.
      if (response.status === 400 && part && !without.has(part)) {
        without.add(part);
        continue;
      }
      throw problem(error, response.status);
    }
    // Remarks on the way to an answer aren't the answer.
    const remarks = new Set<string>();
    const items: Record<string, any>[] = [];
    let finished = false;
    for await (const event of events(response.body, limit)) {
      // Aborting fetch cannot discard events from a read we already have.
      limit.throwIfAborted();
      const { type, item } = event;
      if (type === "response.output_item.added") {
        if (item?.phase === "commentary") remarks.add(item.id);
        if (item?.type === "web_search_call") {
          outside?.();
          doing("Searching the web…");
          look?.(item.id, { title: "Search the web" });
        }
        if (item?.type === "function_call")
          doing(doingWith(tools.find((t) => t.name === item.name)));
      } else if (type === "response.output_item.done") {
        items.push(item);
        if (item?.type === "web_search_call") look?.(item.id, looked(item));
      } else if (type === "response.output_text.delta") {
        if (remarks.has(event.item_id)) aside += event.delta;
        else say(event.item_id, event.delta);
      } else if (type === "response.refusal.delta")
        say(event.item_id, event.delta);
      else if (type === "response.failed") throw problem(event.response?.error);
      else if (type === "error") throw problem(event.error ?? event);
      else if (type === "response.incomplete") break;
      else if (type === "response.completed") {
        finished = true;
        const u = event.response?.usage;
        if (u) {
          total.input += u.input_tokens;
          total.output += u.output_tokens;
          total.cached += u.input_tokens_details?.cached_tokens ?? 0;
        }
        break;
      }
    }
    const asked = items.filter((item) => item?.type === "function_call");
    if (finished && asked.length && round++ < longest) {
      input.push(
        ...items,
        ...(await Promise.all(
          asked.map(async (item) => {
            let args: unknown;
            try {
              args = JSON.parse(item.arguments || "{}");
            } catch {}
            return {
              type: "function_call_output",
              call_id: item.call_id,
              output: (await use(tools, item.name, args, limit)).output,
            };
          }),
        )),
      );
      continue;
    }
    if (finished && !text.trim() && aside.trim()) say("aside", aside);
    if (finished && (text.trim() || enough?.()))
      return total.input ? total : undefined;
    throw text
      ? new ReplyError(
          "unknown",
          "ChatGPT stopped before finishing this reply. Ask it to continue.",
        )
      : problem();
  }
}

// Which models this plan offers, the usual one first. No message is sent.
export async function chatgptModels() {
  if (!standIn() && !(await loginState()).direct) return codexModels();
  const response = await ask("/models", AbortSignal.timeout(15000));
  if (!response.ok)
    throw new CatalogError(
      [401, 403].includes(response.status)
        ? "access"
        : response.status === 429
          ? "limited"
          : "unavailable",
    );
  const { models } = (await response.json()) as {
    models?: {
      slug?: unknown;
      visibility?: unknown;
      display_name?: unknown;
      description?: unknown;
      supported_reasoning_levels?: { effort?: unknown }[] | null;
      default_reasoning_level?: unknown;
      available_access_programs?: { cyber?: unknown } | null;
    }[];
  };
  const catalog = new Catalog();
  for (const m of models ?? [])
    if (m?.visibility === "list")
      // Its own display name is often just the id again.
      catalog.add(
        m.slug,
        m.display_name === m.slug ? undefined : m.display_name,
        m.description,
        {
          efforts: m.supported_reasoning_levels?.map?.((x) => x?.effort),
          usual: m.default_reasoning_level,
          cyber: m.available_access_programs?.cyber,
        },
      );
  return catalog.models();
}
