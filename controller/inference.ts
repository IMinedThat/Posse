import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
export type Message = { role: string; content: string };
export type Usage = {
  input: number;
  output: number;
  cached: number;
  truncated?: boolean;
};
import { headers, keyAuth, type Provider } from "./providers.ts";
export type Source = { provider?: Provider; apiKey: string; model: string };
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
                parts: [{ text: m.content }],
              })),
            generationConfig: { maxOutputTokens: 2048 },
          }),
        },
      );
      if (!response.ok) throw Error("Provider rejected request");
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
          messages: messages.slice(1),
        }),
      });
      if (!response.ok) throw Error("Provider rejected request");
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
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]),
      headers: {
        "content-type": "application/json",
        ...auth,
      },
      body: JSON.stringify({
        input: messages,
        model: source.model,
        store: false,
        max_output_tokens: 2048,
        tools: [],
      }),
    });
    if (!response.ok) throw Error("Provider rejected request");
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
  child.stdin.end(JSON.stringify(messages));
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
