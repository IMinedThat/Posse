import { apps } from "./app-catalog.ts";
import { official } from "./official.ts";

// Which services fit a bot, from its own role, instructions and saved tasks.
// It only compares words on this computer. No model is asked and nothing is
// sent anywhere, and every suggestion says what it came from.
export type Suggestion = { name: string; why: string };
type Bot = {
  role: string;
  instructions: string;
  tasks: { name: string; steps: string }[];
};
const catalog = [
  "Workspace clock",
  "Microsoft Learn",
  "OpenAI Docs",
  "Grafana",
];
export const names = [
  ...new Set([
    ...official.map((e) => e.name),
    ...apps.map((a) => a.name),
    ...catalog,
  ]),
];
// What people write about, and where that lives.
export const topics: [says: string, words: RegExp, names: string[]][] = [
  [
    "email",
    /\b(?:e-?mails?|inbox(?:es)?|newsletters?)\b/i,
    ["Gmail", "Outlook"],
  ],
  [
    "meetings",
    /\b(?:meetings?|minutes|transcripts?|notetak\w+|stand-?ups?)\b/i,
    ["Google Calendar", "Granola", "Wispr Flow", "Google Meet"],
  ],
  [
    "scheduling",
    /\b(?:calendars?|schedul\w+|appointments?|bookings?|chief of staff|assistant)\b/i,
    ["Google Calendar", "Calendly", "Gmail"],
  ],
  [
    "code",
    /\b(?:code|coding|developers?|engineer(?:s|ing)?|pull requests?|repositor(?:y|ies)|software|bugs?)\b/i,
    ["GitHub", "Linear", "Sentry"],
  ],
  [
    "documents",
    /\b(?:documents?|docs|writing|writer|editor|reports?|notes?|wiki)\b/i,
    ["Google Docs", "Notion", "Google Drive"],
  ],
  [
    "numbers",
    /\b(?:spreadsheets?|budgets?|financ\w+|accounting|data|analy(?:st|sis|tics|ze))\b/i,
    ["Google Sheets", "Airtable", "Facts and math"],
  ],
  [
    "presentations",
    /\b(?:slides?|presentations?|decks?|pitch(?:es)?)\b/i,
    ["Google Slides", "Canva"],
  ],
  [
    "projects",
    /\b(?:projects?|tasks?|to-?dos?|deadlines?|roadmaps?|tickets?)\b/i,
    ["Linear", "Todoist", "Asana"],
  ],
  [
    "research",
    /\b(?:research\w*|news|trends?|competitors?|facts?)\b/i,
    ["Web search", "Facts and math"],
  ],
  [
    "travel",
    /\b(?:travel\w*|trips?|flights?|itinerar(?:y|ies)|vacations?)\b/i,
    ["Flights", "Google Maps", "Google Calendar"],
  ],
  [
    "design",
    /\b(?:design\w*|graphics?|brand(?:s|ing)?)\b/i,
    ["Canva", "Figma"],
  ],
  [
    "customers",
    /\b(?:sales|customers?|clients?|leads?|crm|support)\b/i,
    ["HubSpot", "Gmail", "Slack"],
  ],
];
const escaped = (name: string) => name.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
// Somebody who writes “never use Slack” doesn't want Slack suggested.
const refused = /\b(?:never|not|don['’]t|avoid|without|no|stop)\b/i;
const sentences = (text: string) => text.split(/[.!?;\n]+/);
export function mentions(text: string, name: string) {
  const word = new RegExp(`(?<![\\w-])${escaped(name)}(?![\\w-])`, "i");
  return sentences(text).some((s) => word.test(s) && !refused.test(s));
}
const about = (text: string, words: RegExp) =>
  sentences(text).some((s) => words.test(s) && !refused.test(s));
const unwanted = (text: string, name: string) =>
  sentences(text).some(
    (s) => s.toLowerCase().includes(name.toLowerCase()) && refused.test(s),
  );

export function suggest(bot: Bot, have: string[] = []): Suggestion[] {
  const found = new Map<string, { score: number; why: string }>();
  const add = (name: string, score: number, why: string) => {
    if (!names.includes(name)) return;
    const before = found.get(name);
    // The strongest reason is the one people read.
    if (!before) found.set(name, { score, why });
    else
      found.set(name, {
        score: before.score + score,
        why: before.score >= score ? before.why : why,
      });
  };
  for (const name of names) {
    const task = bot.tasks.find(
      (t) =>
        t.steps.split("\n").some(
          (l) =>
            /^Requires:/i.test(l) &&
            l
              .slice(9)
              .split(",")
              .some((x) => x.trim() === name),
        ) || mentions(t.name + "\n" + t.steps, name),
    );
    if (task) add(name, 1000, `Used in its task “${task.name}”`);
    if (mentions(bot.instructions, name))
      add(name, 500, "Named in its instructions");
    if (mentions(bot.role, name)) add(name, 500, "Named in its role");
  }
  const saved = bot.tasks.map((t) => t.name + "\n" + t.steps).join("\n");
  for (const [says, words, list] of topics)
    list.forEach((name, i) => {
      if (about(bot.role, words))
        add(name, 60 - i * 10, `Its role is about ${says}`);
      if (about(bot.instructions, words))
        add(name, 40 - i * 10, `Its instructions mention ${says}`);
      if (about(saved, words))
        add(name, 24 - i * 6, `Its tasks mention ${says}`);
    });
  const text = bot.role + "\n" + bot.instructions;
  const list = [...found]
    .filter(([name]) => !have.includes(name) && !unwanted(text, name))
    .sort((a, b) => b[1].score - a[1].score)
    .map(([name, { why }]) => ({ name, why }));
  // Useful for anyone, and there is nothing to sign in to.
  for (const { name, account } of official)
    if (
      ["Web search", "Facts and math", "Flights"].includes(name) &&
      !account &&
      !have.includes(name) &&
      !unwanted(text, name) &&
      !list.some((s) => s.name === name)
    )
      list.push({ name, why: "Works without an account" });
  return list.slice(0, 12);
}
