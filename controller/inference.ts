import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
export type Picture = { type: string; data: string };
export type Message = { role: string; content: string; images?: Picture[] };
// Something a model may use while it answers.
export type Tool = {
  write?: boolean;
  // It can put an email on a card, where the person sends it. By itself that
  // changes nothing.
  shows?: boolean;
  name: string;
  description: string;
  parameters: Record<string, any>;
  // Whose it is, as the person knows it.
  service: string;
  // What the chat says meanwhile, unless the service says enough.
  step?: string;
  // What one use of it does, for the chat's history.
  about: (
    args: Record<string, unknown>,
  ) => Pick<Step, "title" | "asked" | "write" | "called">;
  run: (
    args: Record<string, unknown>,
    signal: AbortSignal,
    going?: Going,
  ) => Promise<string>;
};
// One use of a tool while it goes on.
export type Going = {
  // Which step of the reply it is.
  n: number;
  // Shows the person what is about to happen and waits for their answer, which
  // is a yes or a NotApproved.
  asks: (
    question: Pick<Step, "ask" | "why">,
    answer: Promise<void>,
  ) => Promise<void>;
  // Called right before a change goes out. It refuses once the reply has ended.
  // From then on nobody can take the change back.
  sent: () => Promise<void>;
  // Leaves it with the person, who decides whenever they like. The step stays
  // open after the reply.
  leaves: (question: Partial<Step>) => Promise<void>;
};
export type Extras = {
  tools?: Tool[];
  // The search that comes with the plan.
  web?: boolean;
  // Sites the person named, which may be opened.
  sites?: string[];
  // Answer fast rather than deeply.
  quick?: boolean;
  // How long to think, when the person chose.
  effort?: string;
  // OpenAI's Trusted Access for Cyber. OpenAI decides who may use a level.
  cyber?: string;
  doing?: (what: string) => void;
  // What is new about a search or page of the plan's own, by its own id.
  look?: (id: string, news: Partial<Step>) => void;
  // It is about to read something from outside, such as a page.
  outside?: () => void;
  // True once nothing may leave through the plan's own search anymore, because
  // private details are in this reply.
  closed?: () => boolean;
  // Whether something it showed already answers the person, such as an email on
  // its card. Then a reply without words is a whole one.
  enough?: () => boolean;
  // How long the reply may take. Only checks change it.
  within?: number;
};
// A whole reply gets five minutes.
export const replyTime = 300000;
export type Usage = {
  input: number;
  output: number;
  cached: number;
  truncated?: boolean;
};
import { refusedWith } from "./endings.ts";
import type { Step } from "./steps.ts";
import { chatEndpoints, headers, keyAuth, type Provider } from "./providers.ts";
import { standInParts } from "./stand-in.ts";
export type Source = { provider?: Provider; apiKey: string; model: string };
export const claudePicture = ({ type, data }: Picture) => ({
  type: "image",
  source: { type: "base64", media_type: type, data },
});
export const openaiMessage = ({ role, content, images }: Message) => ({
  role,
  content: images?.length
    ? [
        ...images.map(({ type, data }) => ({
          type: "input_image",
          image_url: `data:${type};base64,${data}`,
        })),
        { type: "input_text", text: content },
      ]
    : content,
});
export async function* generate(
  messages: Message[],
  path: string,
  signal: AbortSignal,
  meter: (u: Usage) => void,
  source?: Source,
) {
  if (source) {
    const auth = headers(source.provider ?? "api-key", source.apiKey);
    if (source.provider === "gemini") {
      if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,99}$/.test(source.model))
        throw Error("Invalid model");
      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          source.model +
          ":generateContent",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]),
          headers: { "content-type": "application/json", ...auth },
          body: JSON.stringify({
            systemInstruction: {
              parts: messages
                .filter((m) => m.role === "system")
                .map((m) => ({ text: m.content })),
            },
            contents: messages
              .filter((m) => m.role !== "system")
              .map((m) => ({
                role: m.role === "assistant" ? "model" : "user",
                parts: [
                  ...(m.images ?? []).map(({ type, data }) => ({
                    inlineData: { mimeType: type, data },
                  })),
                  { text: m.content },
                ],
              })),
            generationConfig: { maxOutputTokens: 2048 },
          }),
        },
      );
      if (!response.ok) throw refusedWith(response.status);
      const body = (await response.json()) as {
        candidates?: {
          finishReason: string;
          content: { parts: { text?: string; thought?: boolean }[] };
        }[];
        usageMetadata?: {
          promptTokenCount: number;
          candidatesTokenCount: number;
          thoughtsTokenCount?: number;
          cachedContentTokenCount?: number;
        };
      };
      const u = body.usageMetadata;
      if (u)
        meter({
          input: u.promptTokenCount,
          output: u.candidatesTokenCount + (u.thoughtsTokenCount ?? 0),
          cached: u.cachedContentTokenCount ?? 0,
        });
      const answer = body.candidates?.[0];
      if (answer?.finishReason !== "STOP") throw Error("No complete response");
      const text = answer.content.parts
        .filter((p) => !p.thought && p.text)
        .map((p) => p.text)
        .join("");
      if (!text) throw Error("No text response");
      yield text;
      return;
    }
    if (source.provider === "anthropic") {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]),
        headers: { "content-type": "application/json", ...auth },
        body: JSON.stringify({
          model: source.model,
          max_tokens: 2048,
          system: messages[0].content,
          messages: messages.slice(1).map(({ role, content, images }) => ({
            role,
            content: images?.length
              ? [...images.map(claudePicture), { type: "text", text: content }]
              : content,
          })),
        }),
      });
      if (!response.ok) throw refusedWith(response.status);
      const body = (await response.json()) as {
        stop_reason: string;
        content: { type: string; text: string }[];
        usage?: {
          input_tokens: number;
          output_tokens: number;
          cache_read_input_tokens?: number;
        };
      };
      if (body.usage) {
        const cached = body.usage.cache_read_input_tokens ?? 0;
        meter({
          input: body.usage.input_tokens + cached,
          output: body.usage.output_tokens,
          cached,
        });
      }
      if (body.stop_reason !== "end_turn") throw Error("No complete response");
      for (const part of body.content)
        if (part.type === "text") yield part.text;
      return;
    }
    if (source.provider && source.provider !== "api-key") {
      const response = await fetch(
        chatEndpoints[source.provider] + "/chat/completions",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
          headers: { "content-type": "application/json", ...auth },
          body: JSON.stringify({
            model: source.model,
            max_tokens: 2048,
            stream: false,
            messages: messages.map(({ role, content, images }) => ({
              role,
              content: images?.length
                ? [
                    { type: "text", text: content },
                    ...images.map(({ type, data }) => ({
                      type: "image_url",
                      image_url: { url: `data:${type};base64,${data}` },
                    })),
                  ]
                : content,
            })),
          }),
        },
      );
      if (!response.ok) throw refusedWith(response.status);
      const { choices, usage } = (await response.json()) as {
        choices?: { message?: { content?: string }; finish_reason?: string }[];
        usage?: { prompt_tokens: number; completion_tokens: number };
      };
      const answer = choices?.[0];
      if (
        usage &&
        Number.isSafeInteger(usage.prompt_tokens) &&
        Number.isSafeInteger(usage.completion_tokens)
      )
        meter({
          input: usage.prompt_tokens,
          output: usage.completion_tokens,
          cached: 0,
          truncated: answer?.finish_reason === "length",
        });
      if (
        typeof answer?.message?.content !== "string" ||
        !answer.message.content.trim() ||
        !["stop", "length"].includes(answer.finish_reason ?? "stop")
      )
        throw Error("No complete response");
      yield answer.message.content;
      return;
    }
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]),
      headers: {
        "content-type": "application/json",
        ...auth,
      },
      body: JSON.stringify({
        input: messages.map(openaiMessage),
        model: source.model,
        store: false,
        max_output_tokens: 2048,
        tools: [],
      }),
    });
    if (!response.ok) throw refusedWith(response.status);
    const body = (await response.json()) as {
      status: string;
      output: { type: string; content?: { type: string; text: string }[] }[];
      usage?: {
        input_tokens: number;
        output_tokens: number;
        input_tokens_details?: { cached_tokens: number };
      };
    };
    if (body.usage)
      meter({
        input: body.usage.input_tokens,
        output: body.usage.output_tokens,
        cached: body.usage.input_tokens_details?.cached_tokens ?? 0,
      });
    if (body.status !== "completed") throw Error("No complete response");
    for (const item of body.output)
      if (item.type === "message")
        for (const part of item.content ?? [])
          if (part.type === "output_text") yield part.text;
    return;
  }
  if (process.env.TEST_WORKSPACE === "1") {
    const truncated = yield* standInParts(messages, signal);
    meter({ input: 40, output: 20, cached: 0, truncated });
    return;
  }
  const linux = process.env.PERSONAL_AI_DATABASE === "container";
  const child = spawn(
    linux ? ".lab/env/bin/python" : ".lab/model/bin/python",
    [linux ? "controller/linux.py" : "controller/model.py", path],
    {
      signal,
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        HF_HUB_OFFLINE: "1",
      },
    },
  );
  const exit = once(child, "close").then(
    ([code]) => code,
    () => -1,
  );
  child.stderr.resume();
  child.stdin.on("error", () => {});
  child.stdin.end(
    JSON.stringify(messages.map(({ role, content }) => ({ role, content }))),
  );
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const value = JSON.parse(line);
      if (typeof value === "string") yield value;
      else meter(value);
    }
    if ((await exit) !== 0) throw Error("No generation");
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

export function estimate(
  auth: string,
  u: Usage,
  rates: { input_rate: string | null; output_rate: string | null },
) {
  if (auth === "none") return 0;
  if (!keyAuth(auth) || rates.input_rate == null || rates.output_rate == null)
    return null;
  return (
    (u.input * Number(rates.input_rate) +
      u.output * Number(rates.output_rate)) /
    1e6
  );
}
