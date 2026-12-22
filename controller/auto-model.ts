import { generate } from "./inference.ts";
import { catalog, modelPath } from "./models.ts";

// The decision has no tools or access to transcripts, credentials or other bots.
// Only the two preinstalled local choices are valid, regardless of model output.
export async function classify(prompt: string, signal: AbortSignal) {
  const messages = [
    {
      role: "system",
      content:
        "Classify each user request based on the effort required to answer. Use one word: easy or hard.",
    },
    { role: "user", content: prompt },
  ];
  for await (const part of generate(
    messages,
    modelPath("qwen-1.5b"),
    signal,
    () => {},
  )) {
    if (part.trim()) return part.trim().toLowerCase();
  }
}
export async function chooseLocalModel(
  prompt: string,
  fallback: string,
  signal: AbortSignal,
  installed = catalog()
    .filter((m) => m.installed)
    .map((m) => m.id),
  decide = classify,
  economy = false,
) {
  signal.throwIfAborted();
  const small = "qwen-0.5b",
    large = "qwen-1.5b";
  if (!installed.includes(small) || !installed.includes(large))
    return installed[0] ?? fallback;
  if (
    prompt.length > 800 ||
    /\x60\x60\x60|\b(?:compare|analy[sz]e|debug|implement|code|function|algorithm|plan|python|typescript|optimi[sz]e|prove|calculate|step.by.step)\b/i.test(
      prompt,
    )
  )
    return large;
  if (/^(hi|hello|hey|thanks|thank you)[.! ]*$/i.test(prompt.trim()))
    return small;
  // Short factual and translation requests still need factual capacity.
  if (
    !economy &&
    /^(?:who|what|when|where|why|how|define|translate|name)\b/i.test(
      prompt.trim(),
    )
  )
    return large;
  if (economy) return small;
  try {
    const label = await decide(
      prompt,
      AbortSignal.any([signal, AbortSignal.timeout(3500)]),
    );
    signal.throwIfAborted();
    if (label === "easy") return small;
    if (label === "hard") return large;
  } catch {
    signal.throwIfAborted();
  }
  return installed.includes(fallback) ? fallback : small;
}
