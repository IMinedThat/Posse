import type { CallRoute } from "../controller/call-route.ts";
import { parse, type Sources } from "./speech.ts";

// Says where the words of a call go, before the microphone opens. The facts come
// from the controller and the chosen voice. Only the wording is here.
export type { CallRoute };
export type Part = {
  // Whose mark it wears. "mac" is this computer.
  who: string;
  name: string;
  gets: string;
  // What it may cost, and what Posse doesn't know about that.
  cost?: string;
};
const services: Record<string, string> = {
  grok: "Grok API",
  openrouter: "OpenRouter",
  zen: "OpenCode Zen",
  ollama: "Ollama",
  compatible: "Compatible server",
  chatgpt: "ChatGPT",
  claude: "Claude",
  "api-key": "OpenAI",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
};
// Which service reads aloud, if any. One without a key gets nothing, because the
// Mac's voice takes over before a word is sent.
export function readerOf(choice: string, { mac, services }: Sources) {
  const picked = parse(choice);
  if (!picked || picked.source === "mac") return;
  const service = services.find((s) => s.id === picked.source);
  if (service) return service.connected ? service : undefined;
  // The list didn't load, so expect the choice to work.
  return services.length || mac.length
    ? undefined
    : { id: picked.source, name: "The voice you chose" };
}
export function parts(
  route: CallRoute,
  bot: string,
  reader?: { id: string; name: string },
): Part[] {
  const plan = route.talk !== "none",
    billed = route.billed;
  const mac: Part = {
    who: "mac",
    name: "This Mac",
    gets: [
      "Turns your voice into text. No recording is saved or sent anywhere.",
      plan ? "" : "A model on it does the talking.",
      reader ? "" : "Its own voice reads the answers.",
      "The written words are saved in Posse.",
    ]
      .filter(Boolean)
      .join(" "),
    cost: "Free",
  };
  const found = [mac];
  if (plan)
    found.push({
      who: route.talk,
      name: services[route.talk] + (route.model ? " · " + route.model : ""),
      gets:
        `Gets the written words, with ${bot}’s name, instructions and memory, to answer you. ` +
        "For work you ask for, it can also search the web and use your Library and the apps this bot can reach. " +
        "It reads the call once more after you hang up, to sum it up in the chat and do what’s left. Part of it goes along again if you bring the call up in the chat." +
        (route.backup
          ? " If it can’t be reached, a model on this Mac answers instead."
          : ""),
      cost: `Counts toward your ${services[route.talk]} plan. Posse can’t see how much a call uses, or whether your plan charges extra past its limits.`,
    });
  if (billed)
    found.push({
      who: route.work,
      name: services[route.work] ?? "Your API key",
      gets: `Only gets work you ask for on the call, with ${bot}’s name and instructions. Not the rest of the call.`,
      cost:
        route.work === "ollama" || route.work === "compatible"
          ? "Check the server’s routing and any fees for this model."
          : "Billed to your API key for each request. Posse can’t tell you the price beforehand.",
    });
  if (reader)
    found.push({
      who: reader.id,
      name: reader.name,
      gets: "Gets the answers as text and reads them aloud. If it fails, this Mac’s voice takes over.",
      cost: "They may charge your account for it, also for words you talk over. Posse doesn’t know the price.",
    });
  return found;
}

// Someone who has read this once isn't stopped again until something changes in
// who gets what.
const drawer = "posse.call-routes";
export const routeKey = (route: CallRoute, reader?: { id: string }) =>
  [
    route.talk,
    route.backup ? "backup" : "",
    route.billed ? route.work : "",
    reader?.id ?? "",
  ].join("|");
const seen = (): string[] => {
  try {
    const kept = JSON.parse(localStorage.getItem(drawer) ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
};
export const knows = (key: string) => seen().includes(key);
export function learn(key: string) {
  try {
    localStorage.setItem(
      drawer,
      JSON.stringify([...new Set([...seen(), key])].slice(-40)),
    );
  } catch {
    // It asks again next time.
  }
}
