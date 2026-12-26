// Picks which saved facts go along with a message. Everyday words say nothing
// about a subject, and a word that few facts share says the most.
const everyday = new Set(
  `the and for are was were you your yours our ours his her hers its they them
  their this that these those with without from into onto over under about after
  before between through during what which who whom whose when where why how all
  any both each few more most other some such not only own same than too very can
  could will would shall should may might must have has had having does did doing
  done been being get got give gave make made take took tell told say said see
  want wants need needs like please help let use used using also just now then
  here there again still really one two out off but nor yet because while until
  today tomorrow yesterday week month year day time thing things something
  anything everything know think thought good new`.match(/\S+/g),
);
// Plurals and simple endings, so "invoices" finds "invoice".
const root = (word: string) =>
  word.length > 4 && word.endsWith("ies")
    ? word.slice(0, -3) + "y"
    : word.length > 3 && /[^su]s$/.test(word)
      ? word.slice(0, -1)
      : word;
// The words that say what a text is about. Accents don't matter, because people
// leave them out.
export const words = (text: string) =>
  new Set(
    (
      text
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .match(/[\p{L}\d]{2,}/gu) ?? []
    )
      .filter((w) => (w.length > 2 || /\d/.test(w)) && !everyday.has(w))
      .map(root),
  );
// Things that belong together without sharing a word. Who asks for a recipe
// needs to hear about an allergy, whatever words it was saved in.
const subjects = [
  /\b(?:eat\w*|food|meals?|dinner|lunch|breakfast|brunch|snacks?|cook\w*|bak(?:e|ing)|recipes?|restaurants?|menu|groceries|dish|dishes|allerg\w*|intoleran\w*|vegan|vegetarian|pescatarian|gluten|lactose|dairy|halal|kosher|diet\w*)\b/i,
  /\b(?:travel\w*|trips?|flights?|fly|flying|hotels?|holidays?|vacations?|airports?|airlines?|trains?|passport|visa|luggage|seat)\b/i,
  /\b(?:doctors?|health\w*|medic\w*|pills?|symptoms?|pregnan\w*|diabet\w*|asthma\w*|workouts?|exercis\w*|injur\w*)\b/i,
];
export type Pick = { id: string; matches: number };
// Facts come newest first. What the message is about goes first. A few recent
// ones fill up what is left, since a fact can matter without sharing a word.
export function relevant(
  prompt: string,
  facts: { id: string; note: string }[],
  most: number,
  recent = 4,
): Pick[] {
  const asked = words(prompt);
  const about = subjects.filter((s) => s.test(prompt));
  const noted = facts.map((f) => ({
    id: f.id,
    words: words(f.note),
    related: about.some((s) => s.test(f.note)),
  }));
  const shared = new Map<string, number>();
  for (const fact of noted)
    for (const w of fact.words)
      if (asked.has(w)) shared.set(w, (shared.get(w) ?? 0) + 1);
  const scored = noted.map((fact) => {
    const found = [...fact.words].filter((w) => asked.has(w));
    return {
      id: fact.id,
      matches: found.length,
      // The same subject says a little more than a word half the facts share.
      weight:
        found.reduce((sum, w) => sum + 1 / shared.get(w)!, 0) +
        (fact.related ? 0.6 : 0),
    };
  });
  const close = scored
    .filter((f) => f.weight)
    .sort((a, b) => b.weight - a.weight || b.matches - a.matches)
    .slice(0, most);
  return [
    ...close,
    ...scored
      .filter((f) => !f.weight)
      .slice(0, Math.max(0, Math.min(recent, most) - close.length)),
  ].map(({ id, matches }) => ({ id, matches }));
}
// Whether two tasks are the same work in other words. Another number, such as a
// size or a year, makes it another task.
export function alike(a: string, b: string) {
  const one = words(a),
    two = words(b);
  // A digit alone distinguishes counts, but adds no weight to word overlap.
  const numbers = (all: Set<string>, text: string) => {
    const found = new Set([...all].filter((w) => /\d/.test(w)));
    for (const digit of text.match(/(?<![\p{L}\d])\d(?![\p{L}\d])/gu) ?? [])
      found.add(digit);
    return [...found].sort().join(" ");
  };
  const fewer = Math.min(one.size, two.size);
  if (fewer < 2 || numbers(one, a) !== numbers(two, b)) return false;
  return [...one].filter((w) => two.has(w)).length / fewer >= 0.7;
}
