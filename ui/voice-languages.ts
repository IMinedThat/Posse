// The catalogue language is independent of dictation and the bot's instructions.
const lines: Record<string, string> = {
  ar: "مرحبًا، هكذا يبدو صوتي عندما نتحدث.",
  de: "Hallo, so klinge ich, wenn wir miteinander sprechen.",
  en: "Hello, this is how I sound when we talk.",
  es: "Hola, así suena mi voz cuando hablamos.",
  fr: "Bonjour, voici ma voix quand on discute.",
  hi: "नमस्ते, बातचीत में मेरी आवाज़ ऐसी सुनाई देती है।",
  it: "Ciao, questa è la mia voce quando parliamo.",
  ja: "こんにちは。これが私の話す声です。",
  ko: "안녕하세요. 대화할 때 제 목소리는 이렇습니다.",
  nl: "Hallo, zo klinkt mijn stem als we praten.",
  pl: "Cześć, tak brzmi mój głos podczas rozmowy.",
  pt: "Olá, é assim que soa a minha voz quando conversamos.",
  ru: "Здравствуйте, так звучит мой голос во время разговора.",
  sv: "Hej, så här låter min röst när vi pratar.",
  tr: "Merhaba, konuşurken sesim böyle geliyor.",
  zh: "你好，这是我们聊天时我的声音。",
};
export const previewLine = (locale: string) =>
  lines[locale.split("-")[0]] || lines.en;
export function locales() {
  const names = new Intl.DisplayNames(["en"], { type: "language" });
  return [
    ...new Set([
      navigator.language,
      ...navigator.languages,
      ...Object.keys(lines)
        .map((code) => new Intl.Locale(code).maximize())
        .map((l) => l.language + "-" + l.region),
    ]),
  ]
    .map((code) => ({ code, label: names.of(code) || code }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
