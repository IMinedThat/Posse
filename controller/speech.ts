import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { usable, look, keep as store, discard } from "./keychain.ts";

// Who reads replies aloud. The voices on this Mac are free and private. The
// others get the words of a reply and nothing else, once a bot is given one.
export type Voice = { id: string; name: string; note?: string };
export class SpeechError extends Error {
  constructor(readonly reason: "access" | "limited" | "unavailable") {
    super("Speech " + reason);
  }
}
type Service = {
  name: string;
  voices: (key: string, language: string) => Promise<Voice[]>;
  say: (key: string, voice: string, text: string) => Promise<Buffer>;
};
const largest = 12 * 1024 * 1024;

async function call(url: string, headers: object, body?: object) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        ...headers,
        ...(body && { "content-type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new SpeechError("unavailable");
  }
  if (response.ok) return response;
  await response.body?.cancel().catch(() => {});
  throw new SpeechError(
    [401, 403].includes(response.status)
      ? "access"
      : [402, 429].includes(response.status)
        ? "limited"
        : "unavailable",
  );
}
async function sound(response: Response) {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > largest) throw new SpeechError("unavailable");
    parts.push(part);
  }
  if (!size) throw new SpeechError("unavailable");
  return Buffer.concat(parts);
}
const list = (rows: unknown) =>
  Array.isArray(rows) ? (rows as Record<string, any>[]) : [];
const short = (text: unknown) =>
  typeof text === "string" && text ? text.slice(0, 60) : undefined;
const spoken = (language: string) => language.split("-")[0];

const cartesia = (key: string) => ({
  authorization: "Bearer " + key,
  "cartesia-version": "2026-08-14",
});
const google = "https://generativelanguage.googleapis.com/v1beta/";
const services: Record<string, Service> = {
  elevenlabs: {
    name: "ElevenLabs",
    voices: async (key) =>
      list(
        (
          await (
            await call("https://api.elevenlabs.io/v2/voices?page_size=100", {
              "xi-api-key": key,
            })
          ).json()
        ).voices,
      ).map((v) => {
        // "Sarah - Mature, Reassuring" is a name and a note in one.
        const [name, ...rest] = String(v.name).split(" - ");
        return {
          id: v.voice_id,
          name,
          note: short(rest.join(" - ") || v.labels?.accent),
        };
      }),
    say: async (key, voice, text) =>
      sound(
        await call(
          `https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`,
          { "xi-api-key": key },
          { text, model_id: "eleven_flash_v2_5" },
        ),
      ),
  },
  google: {
    name: "Google Gemini",
    voices: async (key, language) =>
      list(
        (
          await (
            await call(
              google +
                "voices?type=prebuilt&page_size=100&language_code=" +
                encodeURIComponent(language),
              { "x-goog-api-key": key },
            )
          ).json()
        ).voices,
      ).map((v) => ({
        id: v.id,
        name: v.display_name || v.id,
        note: short(v.persona || v.accent),
      })),
    say: async (key, voice, text) => {
      const body = await (
        await call(
          google + "interactions",
          { "x-goog-api-key": key },
          {
            model: "gemini-3.8-flash-tts",
            input: [{ type: "user_input", content: [{ type: "text", text }] }],
            response_format: { type: "audio" },
            generation_config: { speech_config: [{ voice }] },
            store: false,
          },
        )
      ).json();
      const audio = list(body.steps)
        .filter((step) => step.type === "model_output")
        .flatMap((step) => list(step.content))
        .filter((part) => part.type === "audio")
        .at(-1);
      if (typeof audio?.data !== "string") throw new SpeechError("unavailable");
      return Buffer.from(audio.data, "base64");
    },
  },
  cartesia: {
    name: "Cartesia",
    voices: async (key, language) =>
      list(
        (
          await (
            await call(
              "https://api.cartesia.ai/voices?limit=100&language=" +
                spoken(language),
              cartesia(key),
            )
          ).json()
        ).data,
      ).map((v) => ({ id: v.id, name: v.name, note: short(v.tagline) })),
    say: async (key, voice, text) =>
      sound(
        await call("https://api.cartesia.ai/tts/bytes", cartesia(key), {
          model_id: "sonic-3.6",
          transcript: text,
          voice,
          output_format: {
            container: "mp3",
            sample_rate: 44100,
            bit_rate: 128000,
          },
        }),
      ),
  },
  deepgram: {
    name: "Deepgram",
    voices: async (key, language) =>
      list(
        (
          await (
            await call("https://api.deepgram.com/v1/models", {
              authorization: "Token " + key,
            })
          ).json()
        ).tts,
      )
        .filter((v) =>
          String(v.canonical_name).match(
            new RegExp("^aura-2-.*-" + spoken(language) + "$"),
          ),
        )
        .map((v) => ({
          id: v.canonical_name,
          name: String(v.name).replace(/^./, (x) => x.toUpperCase()),
          note: short(v.metadata?.accent),
        })),
    say: async (key, voice, text) =>
      sound(
        await call(
          "https://api.deepgram.com/v1/speak?model=" + voice,
          { authorization: "Token " + key },
          { text },
        ),
      ),
  },
  grok: {
    name: "Grok",
    voices: async (key) =>
      list(
        (
          await (
            await call("https://api.grok.com/v1/tts/voices", {
              authorization: "Bearer " + key,
            })
          ).json()
        ).voices,
      ).map((v) => ({ id: v.voice_id, name: v.name })),
    say: async (key, voice, text) =>
      sound(
        await call(
          "https://api.grok.com/v1/tts",
          { authorization: "Bearer " + key },
          { text, voice_id: voice, language: "auto" },
        ),
      ),
  },
};

const drawer = "Posse voice";
const keys = new Map<string, string | null>();
async function keyFor(source: string) {
  if (!keys.has(source))
    keys.set(
      source,
      usable() ? await look(drawer, source).catch(() => null) : null,
    );
  return keys.get(source) ?? undefined;
}
async function keep(source: string, key: string) {
  if (usable()) await store(drawer, source, key);
  keys.set(source, key);
}
async function forget(source: string) {
  if (usable() && (await keyFor(source))) await discard(drawer, source);
  keys.set(source, null);
}

function mac(args: string[], text?: string) {
  return new Promise<Buffer>((ok, fail) => {
    const child = execFile(
      resolve(existsSync("bin/speak") ? "bin/speak" : ".lab/speak"),
      args,
      { timeout: 30000, maxBuffer: largest, encoding: "buffer" },
      (error, out) =>
        error ? fail(new SpeechError("unavailable")) : ok(out as Buffer),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(text);
  });
}
const kinds = ["", "", "Enhanced", "Premium"];
async function macVoices(language: string): Promise<Voice[]> {
  if (process.platform !== "darwin") return [];
  const found: { id: string; name: string; locale: string; quality: number }[] =
    JSON.parse(String(await mac(["--list", language])));
  const place = new Intl.DisplayNames(["en"], { type: "region" });
  return found.map((v) => ({
    id: v.id,
    // The Mac may already say "Ava (Premium)".
    name: v.name.replace(/ \((?:Enhanced|Premium)\)$/, ""),
    note: [
      kinds[v.quality],
      v.locale !== language && place.of(v.locale.split("-")[1] ?? "US"),
    ]
      .filter(Boolean)
      .join(", "),
  }));
}

const id = /^[\w.:-]{1,120}$/;
const tongue = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
type Result = { status: number; body?: unknown; audio?: Buffer };
export async function speech(input: Record<string, unknown>): Promise<Result> {
  const { op, source, key, voice, text } = input;
  const language =
    typeof input.language === "string" && tongue.test(input.language)
      ? input.language
      : "en-US";
  const service =
    typeof source === "string" && Object.hasOwn(services, source)
      ? services[source]
      : undefined;
  try {
    if (op === "list") {
      const [own, ...ready] = await Promise.all([
        macVoices(language).catch(() => []),
        ...Object.keys(services).map(keyFor),
      ]);
      return {
        status: 200,
        body: {
          mac: own,
          services: Object.entries(services).map(([id, { name }], i) => ({
            id,
            name,
            connected: !!ready[i],
          })),
        },
      };
    }
    if (op === "say") {
      if (
        typeof voice !== "string" ||
        !id.test(voice) ||
        typeof text !== "string" ||
        !text.trim() ||
        text.length > 1000
      )
        return { status: 400 };
      if (source === "mac")
        return { status: 200, audio: await mac([voice], text) };
      if (!service) return { status: 400 };
      const saved = await keyFor(source as string);
      if (!saved) throw new SpeechError("access");
      return { status: 200, audio: await service.say(saved, voice, text) };
    }
    if (!service) return { status: 400 };
    if (op === "disconnect") {
      await forget(source as string);
      return { status: 200, body: {} };
    }
    if (op !== "voices" && op !== "connect") return { status: 400 };
    if (
      op === "connect" &&
      (typeof key !== "string" || !/^[\w.-]{16,512}$/.test(key))
    )
      return { status: 400 };
    const used =
      op === "connect" ? (key as string) : await keyFor(source as string);
    if (!used) throw new SpeechError("access");
    // Asking for the voices also shows whether a new key works.
    const voices = (await service.voices(used, language))
      .filter((v) => typeof v.name === "string" && id.test(v.id))
      .slice(0, 200);
    if (op === "connect") await keep(source as string, used);
    return { status: 200, body: { voices } };
  } catch (error) {
    return {
      status: 502,
      body: {
        reason: error instanceof SpeechError ? error.reason : "unavailable",
      },
    };
  }
}
