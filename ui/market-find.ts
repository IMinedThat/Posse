// Search in Marketplace. Every word has to be found somewhere, in any order, so
// “google calendar read” works. A name comes before a description.
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
// Asked only when nothing matches as typed.
const also: Record<string, string> = {
  mail: "email",
  gsuite: "google workspace",
  "g suite": "google workspace",
  repo: "github",
  repos: "github",
  gh: "github",
  whisper: "wispr",
  whispr: "wispr",
  flow: "wispr flow",
  transcription: "transcripts",
  notetaking: "notetaker",
  spreadsheet: "sheets",
  weather: "web search",
  browse: "web search",
  "to-do": "to do",
  todo: "to do",
  crm: "hubspot",
  mcp: "custom",
};
export type Good = { name: string; about?: string; words?: string };
export function rank(good: Good, search: string) {
  const terms = plain(search).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return 1;
  const name = plain(good.name);
  const all = plain([good.name, good.about, good.words].join(" "));
  if (!terms.every((t) => all.includes(t))) return 0;
  const whole = terms.join(" ");
  return name === whole
    ? 5
    : name.startsWith(whole)
      ? 4
      : name.includes(whole)
        ? 3
        : terms.every((t) => name.includes(t))
          ? 2
          : 1;
}
export function find<T extends Good>(goods: T[], search: string): T[] {
  const look = (words: string) =>
    goods
      .map((good) => [rank(good, words), good] as const)
      .filter(([n]) => n)
      // Equal ones keep their place.
      .sort((a, b) => b[0] - a[0])
      .map(([, good]) => good);
  const found = look(search);
  const key = plain(search).trim();
  const other = Object.hasOwn(also, key) ? also[key] : undefined;
  return found.length || !other ? found : look(other);
}
