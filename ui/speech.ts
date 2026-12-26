import { voices as built } from "./voice.ts";

// Picks a voice for each bot and plays what it says, sentence by sentence.
export type Voice = { id: string; name: string; note?: string };
export type Sources = {
  mac: Voice[];
  services: { id: string; name: string; connected: boolean }[];
};

export async function speech(input: object, signal?: AbortSignal) {
  const result = await fetch("/speech", {
    method: "POST",
    signal,
    headers: {
      "X-Posse-Protocol": "3",
      authorization: "Bearer " + (sessionStorage.getItem("workspace") ?? ""),
    },
    body: JSON.stringify({ language: navigator.language, ...input }),
  });
  if (result.ok) return result;
  const { reason } = await result.json().catch(() => ({}));
  throw new Error(reason ?? "unavailable");
}
const catalogues = new Map<string, Sources>();
let known: Promise<Sources> | undefined;
export function sources(again = false) {
  if (again) catalogues.clear();
  if (!known || again)
    known = speech({ op: "list" })
      .then((r) => r.json())
      .catch(() => {
        // Ask again next time. The browser's own voices still work.
        known = undefined;
        return { mac: [], services: [] };
      });
  return known;
}

// A choice is "service:voice", such as "mac:com.apple…".
export const voiceOf = (bot: string) => {
  try {
    return localStorage["voice." + bot] ?? "";
  } catch {
    return "";
  }
};
// A Mac voice can belong to a catalogue outside the system language.
// Keep the default cache intact for accounts, calls and other bots.
async function catalogue(choice: string) {
  const language = choice.startsWith("mac:") && voiceOf("catalogue." + choice);
  if (!language || language === navigator.language) return sources();
  const known = catalogues.get(language);
  if (known) return known;
  try {
    const response = await speech({ op: "list", language });
    const result = (await response.json()) as Sources;
    catalogues.set(language, result);
    return result;
  } catch {
    return sources();
  }
}
// The chosen voice by name, or whose it is when that can't be told.
export async function voiceLabel(bot: string) {
  const picked = parse(voiceOf(bot));
  const { mac, services } = await catalogue(voiceOf(bot));
  if (!picked || picked.source === "mac")
    return (mac.find((v) => v.id === picked?.voice) ?? mac[0])?.name ?? "";
  return services.find((s) => s.id === picked.source)?.name ?? "";
}
export const saveVoice = (key: string, value: string) => {
  try {
    localStorage["voice." + key] = value;
  } catch {}
};
export function parse(choice: string) {
  const at = choice.indexOf(":");
  return at > 0
    ? { source: choice.slice(0, at), voice: choice.slice(at + 1) }
    : undefined;
}

type On = {
  start?: (at: number) => void;
  // How many letters of the current part were heard so far.
  heard?: (letters: number) => void;
  // The chosen voice failed or the reply is text only.
  problem?: (message: string) => void;
  end: () => void;
};
const pieces = (part: string) =>
  part.match(/.{1,600}(?:\s|$)|.{1,600}/gs) ?? [];

// Reads the parts in order and returns a way to stop.
export function say(all: string[], choice: string, speed: number, on: On) {
  // Long sentences are split, but still count as one part.
  const parts = all.flatMap((part, at) => {
    let before = 0;
    return pieces(part).map((text) => {
      const piece = { text, at, before };
      before += text.length;
      return piece;
    });
  });
  const abort = new AbortController();
  let audio: HTMLAudioElement | undefined,
    speaking = false;
  const over = () => abort.signal.aborted;
  const clips = new Map<string, Promise<Blob>>();
  const clip = (picked: { source: string; voice: string }, i: number) => {
    const key = picked.source + ":" + picked.voice + ":" + i;
    if (!clips.has(key)) {
      const blob = speech(
        { op: "say", ...picked, text: parts[i].text },
        abort.signal,
      ).then((r) => r.blob());
      blob.catch(() => {});
      clips.set(key, blob);
    }
    return clips.get(key)!;
  };
  async function play(picked: { source: string; voice: string }, i: number) {
    const ready = clip(picked, i);
    // The next sentence is fetched early, so there is no gap.
    if (parts[i + 1])
      void ready.then(
        () => void (over() || clip(picked, i + 1)),
        () => {},
      );
    const url = URL.createObjectURL(await ready);
    if (over()) return URL.revokeObjectURL(url);
    try {
      await new Promise<void>((ok, fail) => {
        const { at, before, text } = parts[i];
        const sound = (audio = new Audio(url));
        sound.playbackRate = sound.defaultPlaybackRate = speed;
        sound.onplaying = () => !over() && !before && on.start?.(at);
        sound.ontimeupdate = () =>
          !over() &&
          sound.duration > 0 &&
          on.heard?.(
            before +
              Math.round((text.length * sound.currentTime) / sound.duration),
          );
        sound.onended = () => ok();
        sound.onerror = () => fail(Error("Unplayable"));
        abort.signal.addEventListener("abort", () => ok());
        sound.play().catch(fail);
      });
    } finally {
      audio = undefined;
      URL.revokeObjectURL(url);
    }
  }
  // The voice the browser brings along, when nothing else is there.
  const plain = async (i: number) => {
    let voice = built()[0];
    if (!voice && "speechSynthesis" in window) {
      // Some browsers list voices in stages. Wait for a usable one.
      await new Promise<void>((ok) => {
        const changed = () => {
          if (built().length) finish();
        };
        const finish = () => {
          clearTimeout(timer);
          speechSynthesis.removeEventListener("voiceschanged", changed);
          abort.signal.removeEventListener("abort", finish);
          ok();
        };
        const timer = setTimeout(finish, 1000);
        speechSynthesis.addEventListener("voiceschanged", changed);
        abort.signal.addEventListener("abort", finish);
      });
      if (over()) return false;
      voice = built()[0];
    }
    if (!voice) {
      on.problem?.("No voice is installed, so replies are text only.");
      return false;
    }
    await new Promise<void>((ok) => {
      const { at, before, text } = parts[i];
      const words = new SpeechSynthesisUtterance(text);
      words.voice = voice;
      words.rate = speed;
      words.onstart = () => {
        if (over()) return;
        if (!before) on.start?.(at);
        // Not every voice reports how far it is, so count all of it.
        on.heard?.(before + text.length);
      };
      words.onboundary = (e) =>
        !over() && e.charIndex && on.heard?.(before + e.charIndex);
      words.onend = words.onerror = () => ok();
      abort.signal.addEventListener("abort", () => ok());
      speaking = true;
      speechSynthesis.speak(words);
    });
    return true;
  };
  void (async () => {
    const { mac, services } = await catalogue(choice);
    let picked = parse(choice);
    if (
      (picked?.source === "mac" && !mac.some((v) => v.id === picked!.voice)) ||
      !picked
    )
      picked = mac[0] && { source: "mac", voice: mac[0].id };
    for (let i = 0; i < parts.length && !over();)
      try {
        if (picked) await play(picked, i);
        else if (!(await plain(i))) break;
        i++;
      } catch (error) {
        if (over()) return;
        const service = services.find((s) => s.id === picked?.source);
        if (service)
          on.problem?.(
            service.name +
              ((error as Error).message === "access"
                ? " didn’t accept your key"
                : (error as Error).message === "limited"
                  ? " says you’ve reached your limit"
                  : " isn’t answering") +
              ", so this is your Mac’s voice.",
          );
        picked =
          service && mac[0] ? { source: "mac", voice: mac[0].id } : undefined;
      }
    if (!over()) on.end();
  })();
  return () => {
    if (over()) return;
    abort.abort();
    audio?.pause();
    if (speaking) speechSynthesis.cancel();
  };
}
