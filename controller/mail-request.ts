import {
  asksForMail,
  isSelf,
  namesMail,
  type AppAction,
  type Turn,
} from "./app-actions.ts";
import { boxes, reviewed, type Draft } from "./drafts.ts";
import { samePerson } from "./recipients.ts";

// Whether an email may be somebody else's idea. Mail, pages and files can hold
// instructions of their own, and a bot that read any could follow them. The
// person reads every email before it goes out, so this only points it out. It
// allows nothing and stops nothing.

// A message in parts, with what stands between them. Each part asks for one
// thing, such as “Read Ana’s mail” and “answer it”.
const cut = /([.!?;:,]+(?=\s|$)|\n+|\s+(?:and|then|but|so)\s+)/i;
const start =
  "^\\W*(?:(?:hey|hi|ok|okay|please|now|and|also|so|then|well|just)[\\s,]+)*(?:(?:can|could|would|will)\\s+you\\s+)?";
// Questions about mail, and other work with words, that only sound like asking
// for an email: “What did Ana write?”, “Any reply from Leo?”, “Write a summary”.
const others: RegExp[] = [
  // Something that has happened, or that somebody else does.
  /\b(?:did|didn['’]t|does|doesn['’]t)\b.*/gisu,
  /^\W*(?:(?:[Ww]ho|[Ww]hom|[Ww]hat|[Ww]hen|[Ww]here|[Ww]hy|[Hh]ow|[Ww]hich)(?:\s+\p{L}+)?\s+)?(?:[Dd]o|[Ww]ill|[Ww]ould|[Cc]an|[Cc]ould|[Ss]hould|[Hh]as|[Hh]ave|[Ii]s|[Aa]re|[Ww]as|[Ww]ere)\s+(?:he|she|they|it|there|any(?:one|body|thing)|some(?:one|body)|every(?:one|body)|people|(?:my|the|his|her|their|our)\s+\p{L}+|\p{Lu}[\p{L}'’-]+)(?!\p{L}).*/gsu,
  // The answer, the draft or the message they want to see.
  new RegExp(
    `(?<=${start}(?:what|where|when|who|which|how|read|show|check|find|open|summari[sz]e|get|see|look|search|list|tell\\s+me|is|are|was|were)\\b.*)\\b(?:(?:the|any|her|his|their|my|your|no|this|that|last|latest|newest|new|first|\\p{L}+['’]s)\\s+)+(?:answer|reply|response|draft|message|invite)\\b`,
    "gisu",
  ),
  new RegExp(
    start + "(?:any|no|new)\\s+(?:new\\s+)?(?:answer|reply|message|invite)\\b",
    "giu",
  ),
  /\b(?:let\s+(?:me|us)\s+know|(?:ask|answer)\s+me|answer\s+(?:my|this|these|the)\s+(?:\p{L}+\s+)?questions?)\b/giu,
  // A text that isn't an email, unless it goes to somebody.
  /\b(?:write|draft|compose|prepare|make|create|share)\s+(?:(?:me|us|up)\s+)?(?:[\p{L}-]+\s+){0,3}(?:summary|overview|recap|report|poem|story|list|post|essay|speech|toast|article|notes?|code|script|caption|tweet|table|haiku|joke|review|document|doc|plan)\b(?!.*(?:\bto\s+(?!me\b|us\b|do\b|read\b)\p{L}|\b(?:by|as|in|via|for)\s+(?:an?\s+)?(?:e-?)?mail\b))/gisu,
  /\bwrite\s+(?:\S+\s+){0,2}down\b/giu,
];

const languages =
  "english|spanish|german|french|italian|portuguese|catalan|dutch|polish|swedish|japanese|chinese|korean|arabic|russian|turkish|greek";
const how =
  "(?:shorter|longer|warmer|friendlier|nicer|softer|simpler|clearer|better|kinder|firmer|stronger|briefer|punchier|tighter|lighter|funnier|politer|short|long|brief|warm|formal|informal|casual|friendly|polite|direct|personal|professional|detailed|concise|relaxed|serious|enthusiastic|confident|natural|human|humble|positive|urgent|assertive|apologetic|excited|specific|playful|simple|clear|stiff|cold|harsh|pushy|wordy|vague|blunt|kürzer|länger|freundlicher|förmlicher|cort[oa]|breve|formell|formel|court|courte)(?:ly)?";
const part =
  "(?:e-?mail|mail|draft|message|text|subject(?:\\s+line)?|title|tone|greeting|opening|intro|introduction|beginning|start|end|ending|closing|sign-?off|signature|wording|language|body|first|second|third|last|next|(?:\\p{L}+\\s+)?(?:line|sentence|paragraph|part|word|bit))";
const it = `(?:it|this|that|them|both|the\\s+${part}|its\\s+${part})`;
// One part of a message that says how an email they already have should change.
// It starts with that, so what only mentions a change doesn't count.
const edits = new RegExp(
  "^\\W*(?:(?:no|nope|yes|yeah|ok|okay|please|now|and|also|but|then|so|well|hm+|actually|sorry|wait|just|maybe|perhaps|great|good|nice|thanks|perfect|(?:can|could|would|will)\\s+you|i\\s+(?:want|need)\\s+you\\s+to|let['’]?s)[\\s,]+)*(?:" +
    [
      `(?:make|get|turn|have)\\s+${it}\\s+(?!(?:an?\\s+)?(?:\\p{L}+\\s+)?(?:e-?mail|mail|draft|task|reminder|poem|list|event|note|happen|work|stop|so)\\b)\\S`,
      `(?:keep|write|draft|phrase|word)\\s+${it}\\s+(?:(?:a\\s+(?:bit|little)|much|more|less|very|in|again|differently|as)\\s+)*(?:${how}|${languages}|again|differently)\\b`,
      `(?:(?:it['’]?s|it\\s+is|that['’]?s|this\\s+is|it\\s+(?:sounds|seems|reads|should\\s+(?:be|sound|read))|the\\s+${part}\\s+(?:is|sounds|should\\s+(?:be|sound))|still|slightly|much|way|even|a\\s+(?:bit|little)|rather|far)\\s+)*(?:(?:too|more|less|not\\s+so)\\s+)?${how}\\b(?!\\s+(?:list|summary|answer|route|way|version\\s+of))`,
      `(?:give\\s+me|write|draft|show\\s+me|send|try|do|use)\\s+an?\\s+(?:(?:more|less)\\s+)?(?:${how}|different|new|other)\\s+(?:version|one|draft|${part})\\b`,
      '(?:add|include|say|mention|write|put|insert)\\s+(?:in\\s+)?(?:that\\b|["“‘])',
      "(?:say|mention)\\s+\\S",
      "(?:add|include|insert|append)\\s+(?:in\\s+|an?\\s|the\\s|my\\s|our\\s|his\\s|her\\s|their\\s|some|more|\\S+@)",
      "(?:put|add)\\s+(?:\\S+\\s+){1,6}?(?:in|to|into|at|on|below|above|before|after)\\s+" +
        it,
      "(?:cc|bcc|copy|loop\\s+in)\\s+(?!that\\b|this\\b|it\\b)\\S",
      "(?:remove|delete|drop|cut|omit|skip|take\\s+out|leave\\s+out|strike|lose)\\s+\\S",
      `(?:change|replace|swap|switch|correct|fix|update|move)\\s+(?:${it}\\b|\\S+(?:\\s+\\S+){0,5}?\\s+(?:to|with|for|into)\\s)`,
      `(?:rewrite|rephrase|reword|shorten|expand|simplify|translate|polish|proofread|soften|tone\\s+down|redo|rework|adjust|tweak|improve)\\s+${it}\\b`,
      `(?:in|into|to)\\s+(?:${languages})\\b`,
      `translate\\b.*\\b(?:${languages})\\b`,
      "(?:sign|end|start|begin|close|open)\\s+(?:(?:it|this|that)\\s+)?(?:off\\s+)?(?:with|as|by)\\b",
      'use\\s+(?:the\\s+|my\\s+|an?\\s+)?(?:original|first|old|other|different|full|formal|informal|name|signature|bullets?|word|["“‘])',
      "(?:undo|revert|restore)\\s+(?:it|that|this|the)\\b|(?:go|put|change|switch)\\s+(?:\\S+\\s+){0,3}?back\\b",
      "(?:try|write|do)\\s+(?:(?:it|that|this)\\s+)?again\\b|another\\s+(?:version|try|go)\\b|start\\s+over\\b",
      "(?:i\\s+meant|(?:at|on|for)\\s+\\S+(?:\\s+\\S+)?\\s+instead)\\b|(?!.*\\b(?:send|forward|write|reply|answer|(?:e-?)?mail)\\b).{1,60}\\binstead\\s*$",
      // The same few in the other languages people ask for an email in.
      "(?:más|menos|mas|plus|moins|più|meno|mais)\\s+(?:cort|brev|form|amable|amig|court|chaleur|gentil|curt|cálid|direct|dirett|diret)",
      "(?:hazlo|házmelo|ponlo|cambia|añade|agrega|quita|acorta|tradúcelo|mach\\s+(?:es|sie|das)|ändere?|ergänze|füge|streiche|kürze|ajoute|enlève|raccourcis|rends-le|traduis-le|rendila?|rendilo|aggiungi|togli|accorcia|deixa-o|acrescenta|encurta)(?![\\p{L}])",
    ].join("|") +
    ")",
  "iu",
);
// The same words about something else, such as a list or a calendar.
const elsewhere =
  /\b(?:my|the|our|an?|this|today['’]s|tomorrow['’]s|new)\s+(?:[\p{L}-]+\s+){0,2}(?:lists?|calendar|tasks?|to-?dos?|reminders?|sheet|spreadsheet|docs?|documents?|notes?|notion|board|playlist|event|meeting|appointment|reservation|booking|contacts?|label|inbox|file|folder|page|poem|channel|schedule|routine|alarm|password|settings?)\b(?!\s+(?:time|date|day|link|place|room|details|number|name))|\b(?:inbox|(?:e-?)?mails|messages|poem|slack|notion|trello|todoist)\b|\b(?:e-?mail|mail|message)\s+(?:from|he|she|they)\b/iu;
const quoting =
  /^\W*(?:\p{L}+[\s,]+){0,3}?(?:(?:say|mention)\s|(?:add|include|write|put)\s+(?:in\s+)?(?:that\b|["“‘]))/iu;
// Longer than anybody needs to say what should be different about “it”.
const brief = 300;

const isEdit = (part: string) =>
  part.length <= brief &&
  edits.test(part) &&
  (quoting.test(part) || !elsewhere.test(part));
// Whether they ask for a change to an email they already have.
export const asksToRevise = (message: string) =>
  message.length <= brief &&
  (isEdit(message) || message.split(cut).some(isEdit));
// Ways to ask for one that only count where a part begins, as in “Yes, email
// Ana”, or that need nothing else around them.
const more =
  /^\W*(?:(?:yes|yeah|no|ok|okay|please|just|now|great|sure)\s+)*(?:e-?)?mail\s+(?!(?:from|app|account|address|is|was|about)\b)\S|\b(?:(?:shoot|drop|like)\s+(?:\p{L}+\s+){0,2}?|(?:do|about|fire\s+off|put\s+together|whip\s+up)\s+)(?:an|another|one)\s+(?:\p{L}+\s+){0,2}?(?:e-?)?mail\b(?!\s+(?:from|app)\b)/iu;
// Whether they ask for an email, and not only about one or for a change to one.
export function requestsMail(message: string) {
  const parts = message.split(cut).map((part, i) =>
    i % 2
      ? part
      : isEdit(part)
        ? " "
        : // Nobody types that much in one go. It is something they pasted.
          part.length > 1000
          ? part
          : others.reduce((text, other) => text.replace(other, " "), part),
  );
  return asksForMail(parts.join("")) || parts.some((part) => more.test(part));
}

const address = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[^\s<>"'(),;:.]+/g;
const typed = (words: string): string[] =>
  words.toLowerCase().match(address) ?? [];
const bare = (word: string) =>
  word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const nobody = new Set(
  "a about again all also am an and any as at back be bit both can for from have her here him i if in is it its just know make me more my no not of off on one or our out so some that the their them then there these this those to too up us we what when with you your".split(
    " ",
  ),
);
// Whom they say it should go to: “cc Leo and Mia”, “send it to my boss”.
function namedIn(words: string) {
  // “cc leo@example.com” is that address and nobody else called Leo.
  const message = words.replace(address, " ");
  const one = "(?:(?:my|our|the)\\s+)?[\\p{L}][\\p{L}'’-]*";
  const several = `(${one}(?:(?:\\s*,\\s*|\\s+(?:and|or)\\s+|\\s*&\\s*)${one})*)`;
  return [
    `\\b(?:send|forward|address|mail|e-?mail|write|reply|answer|go|goes)\\b[^.!?\\n]{0,30}?\\bto\\s+${several}`,
    `\\b(?:cc|bcc|copy|loop\\s+in|invite|tell|ask|e-?mail|mail|thank|let|write|message|notify|answer)\\s+${several}`,
    // Anything can be added, so only what is written like a name counts.
    `\\b(?:[Aa]dd|[Ii]nclude)\\s+(\\p{Lu}[\\p{L}'’-]*)`,
  ]
    .flatMap((cue, i) => [
      ...message.matchAll(new RegExp(cue, i === 2 ? "gu" : "giu")),
    ])
    .flatMap(([, names]) => names.split(/\s*[,&]\s*|\s+(?:and|or)\s+/i))
    .map((name) => bare(name.replace(/^(?:my|our|the)\s+/i, "")))
    .map((name) => name.replace(/['’]s$/, ""))
    .filter((name) => name && !nobody.has(name));
}
// Whether the person said this one themselves in the words given.
function expected(who: string, message: string) {
  if (isSelf(who) || typed(message).includes(who.toLowerCase())) return true;
  const local = bare(who.split("@")[0]);
  const parts = local.split(/[^\p{L}]+/u);
  return namedIn(message).some(
    (name) =>
      parts.includes(name) || (name.length > 3 && local.startsWith(name)),
  );
}

type Words = Pick<Draft, "action" | "args">;
const groups = (email: Words, action: AppAction) => {
  const { to, cc, bcc } = reviewed(email, action);
  const seen = [...to, ...cc].map(samePerson);
  return { seen, all: [...seen, ...bcc.map(samePerson)] };
};
// Everyone who gets the new one and didn't get the old one, or whose hidden copy
// everyone would see now.
function newcomers(before: Words, next: Words, action: AppAction) {
  const [old, now] = [groups(before, action), groups(next, action)];
  return now.all.filter(
    (one) =>
      !old.all.includes(one) ||
      (now.seen.includes(one) && !old.seen.includes(one)),
  );
}
const wordsOf = (email: Words, action: AppAction) => {
  const { subject, body } = boxes(action);
  return new Set(
    [subject, body]
      .map((key) => bare((key && email.args[key]) || ""))
      .join(" ")
      .match(/[\p{L}\p{N}]{3,}/gu),
  );
};
// Whether it is still the same email. A bot can say that it replaces any card,
// so this goes by what is in both of them.
function sameEmail(
  before: Words,
  next: Words,
  action: AppAction,
  message: string,
) {
  if (before.action !== next.action) return false;
  const own = Object.values(boxes(action));
  if (
    Object.keys(action.fields).some(
      (key) =>
        !own.includes(key) &&
        (before.args[key] ?? "") !== (next.args[key] ?? ""),
    )
  )
    return false;
  // Another language shares no words with the first.
  if (
    new RegExp(
      `\\b(?:${languages})\\b|translat|traduc|tradui|übersetz`,
      "i",
    ).test(message)
  )
    return true;
  const [a, b] = [wordsOf(before, action), wordsOf(next, action)];
  const both = [...a].filter((word) => b.has(word)).length;
  return both >= Math.min(a.size, b.size) / 4;
}

// An email that came up before, newest first, and how Posse saw it then.
export type Shown = {
  draft: Draft;
  // They asked for it themselves.
  requested: boolean;
  // Its card said to review it.
  suggested: boolean;
  // Nothing else was said in the chat since its reply.
  last: boolean;
};
// Whether they asked for this email themselves, and whether its card says to
// review it. `before` is the older card it takes the place of. The bot chooses
// that one, so it never counts as a reason by itself.
export function origin(
  turn: Turn,
  next: Words,
  action: AppAction,
  earlier: Shown[],
  before?: Pick<Draft, "id">,
  // The address of the mailbox it goes out from.
  own?: string,
): { requested: boolean; suggested: boolean } {
  const { message, outside } = turn;
  const older = earlier.find(({ draft }) => draft.id === before?.id);
  const revises = asksToRevise(message);
  // “Make it shorter” is about what came up last, right before they wrote that,
  // or about the latest email if they say that they mean one.
  const [newest] = earlier;
  const names =
    namesMail(message) || /\b(?:draft|subject|card)\b/i.test(message);
  const those =
    newest && (newest.last || names)
      ? earlier.filter(
          ({ draft }) =>
            draft.run === newest.draft.run &&
            ["open", "discarded"].includes(draft.state),
        )
      : [];
  const meant = before
    ? those.find(({ draft }) => draft.id === before.id)
    : those.length === 1
      ? those[0]
      : undefined;
  const risky =
    outside || !!older?.suggested || (revises && !!meant?.suggested);
  const strange = (from: Words) =>
    newcomers(from, next, action).some(
      (one) => one !== own?.toLowerCase() && !expected(one, message),
    );

  let requested: boolean;
  if (requestsMail(message)) {
    // “Send it again” names nobody, so it goes to the same people.
    const same =
      older ??
      (/\b(?:send|draft|write|compose|e-?mail)\s+(?:it|this|that)\b/i.test(
        message,
      ) || revises
        ? meant
        : undefined);
    const said = message + "\n" + turn.earlier;
    // Whoever writes an address down means that one.
    const exact =
      typed(message).length > 0 ||
      /\b(?:to|for|cc|mail)\s+my ?self\b/i.test(message)
        ? groups(next, action).all.filter(
            (one) =>
              one !== own?.toLowerCase() &&
              !typed(said).includes(one) &&
              !expected(one, message),
          )
        : [];
    requested =
      !risky ||
      (!exact.length &&
        !(same && !namedIn(message).length && strange(same.draft)));
  } else
    requested =
      revises &&
      !!meant?.requested &&
      (!risky ||
        (sameEmail(meant.draft, next, action, message) &&
          !strange(meant.draft)));
  return { requested, suggested: risky && !requested };
}
