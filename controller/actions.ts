import { wallNow, when } from "./when.ts";
export type Proposal = {
  prompt: string;
  days: number[];
  time: string;
  tomorrow: boolean;
  minutes?: number;
  start?: string;
  until_day?: string;
  zone?: string;
  problem?: string;
  // "Remind me to…": said back when it is due, without asking a model.
  reminder?: boolean;
};
const names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// "9 p.m." means 9 pm. Speech recognition writes it with the dots.
const plainTime = (text: string) =>
  text.replace(/(\d)\s*([ap])\.\s?m\b\.?/gi, "$1 $2m");
const manners =
  /^(?:(?:hey|hi|ok|okay|so|also|and)\b[,!]?\s+)?(?:please\s+)?(?:(?:can|could|would|will) you\s+|i(?:['’]d| would) like you to\s+|i (?:want|need) you to\s+)?(?:please\s+)?/i;
// What a request to do something starts with.
const orders =
  /^(?:please |then |just |also |always )*(?:remind|tell|give|send|get|show|write|draft|make|create|prepare|plan|list|summari[sz]e|check|review|look|find|search|read|watch|track|monitor|compare|collect|gather|report|update|message|text|email|e-mail|mail|post|ask|have|let|call|ring|phone|wake|nudge|ping|greet|say|wish|suggest|recommend|pick|choose|propose|brief|clean|sort|organi[sz]e|go|run|do|start|stop|open|close|take|drink|eat|walk|water|feed|pay|buy|order|book|renew|cancel|stretch|exercise|train|practi[sc]e|study|learn|journal|meditate|rest|sleep|turn|set|save|add|count|calculate|translate|proofread|follow|help|motivate|quiz|test|teach|share|analy[sz]e|research|generate|compile|log|note|record|test|back up|clear|empty|include)\b/i;
// Someone talking about their day, not asking for anything.
const telling =
  /^(?:(?:that|because|since|when|if|and|but) )?(?:i(?!['’]d like| (?:want|need|would like))(?:['’]\w+)?|we|he|she|it|they|you(?! (?:should|must|could|can))|there|this|these|those|my|our|his|her|their|the|people|everyone|everybody|someone|nobody|is|are|was|were|has|have been|feels?|seems?|gets?|makes? me)\b/i;
const asking = /\?\s*$/;
const cadences =
  "(?:every|each) (?:single )?(?:(?:\\d+|half|other|a|one|two|three|four|five|six|eight|ten|twelve|fifteen|twenty|thirty|forty-five|ninety) )?(?:minutes?|hours?|day|weekday|weekend|morning|afternoon|evening|night|month|year|week|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\\b";
const starts = new RegExp(
  "^(?:" + cadences + "|daily\\b|weekdays\\b|nightly\\b|hourly\\b)",
  "i",
);
const moments =
  /^(?:tomorrow|today|tonight|at \d|at (?:noon|midnight)|in (?:the (?:morning|evening|afternoon)|(?:about )?(?:\d+|an?|half|one|two|three|five|ten|fifteen|twenty|thirty) )|on (?:the \d|\w+day\b|\w+ \d)|(?:next|this) \w+day\b)/i;
// A schedule only starts from a request for one. Everything else is talk, and
// a bot that wants to offer one can still do so from its answer.
function wantsSchedule(s: string, polite: boolean): string | undefined {
  const made =
    /^(?:set up|create|schedule|make|start|set|add) (?:me )?(?:a |an )?(?:new )?(daily |weekly |weekday |recurring )?(?:routine|reminder)\b/i.exec(
      s,
    );
  if (made)
    return (
      (/daily|weekday/i.test(made[1] ?? "")
        ? made[1].trim().toLowerCase() === "daily"
          ? "every day "
          : "every weekday "
        : "") + s.slice(made[0].length)
    );
  if (/^remind me\b/i.test(s)) {
    const rest = s.slice(9).trim();
    // "Remind me what we decided" is a question.
    if (
      /^(?:again\b,? ?)?(?:what|why|who|whom|whose|where|when|which|how|if|whether)\b/i.test(
        rest,
      )
    )
      return;
    if (/^(?:of|again|please)\b/i.test(rest) && !when(rest).time) return;
    return rest;
  }
  if (starts.test(s)) {
    const { text, time } = when(s);
    const rest = text.replace(/^[,:;\s-]+/, "");
    if (telling.test(rest)) return;
    if (
      !rest ||
      orders.test(rest) ||
      /^i(?:['’]d like| (?:want|need|would like))\b/i.test(rest) ||
      (time && !asking.test(s)) ||
      // "Every day: water the plants"
      (/^\S+(?: \S+){0,3}[,:]/.test(s) && !asking.test(s)) ||
      (/^every (?:day|weekday|\d+)\b/i.test(s) && !asking.test(s))
    )
      return s;
    return;
  }
  // "Tomorrow at 9, call mom" and "At 5, remind me to stretch".
  if (moments.test(s)) {
    const { text, time } = when(s);
    const rest = text.replace(/^[,:;\s-]+/, "");
    if (/^remind me\b/i.test(rest)) return s;
    if (time && /^tomorrow\b/i.test(s) && orders.test(rest)) return s;
    return;
  }
  // "Check the news every morning at 8": one plain request that ends in when.
  if (
    orders.test(s) &&
    (polite || !asking.test(s)) &&
    s.length < 300 &&
    !/[.!?\n]\s*\S/.test(s) &&
    !/\b(?:who|that|which|where|because|if|whether|why|how|when|about (?:a|an|the|my|someone))\b/i.test(
      s,
    )
  ) {
    const tail = new RegExp(cadences, "i").exec(s);
    if (!tail) return;
    const { time, minutes } = when(s);
    // Nothing but the time may come after "every morning".
    const { text } = when(s.slice(tail.index));
    if ((time || minutes) && !/[\p{L}\p{N}]/u.test(text)) return s;
  }
}
export function propose(
  text: string,
  prior?: Proposal,
  now = new Date(),
): Proposal | undefined {
  const plain = plainTime(text).trim();
  const polite = manners.exec(plain)![0];
  let s = plain.slice(polite.length);
  if (/^(?:["“‘'`]|explain |how |do not |don.t |never |show me how )/i.test(s))
    return;
  const asked = wantsSchedule(s, /you/i.test(polite));
  if (asked === undefined && !prior) return;
  const reminds =
    /\bremind me\b/i.test(s) || /^\S+(?: \S+){0,3} reminder\b/i.test(s);
  s =
    asked ??
    // "Make it ten" is about the time on the card.
    s.replace(
      /^(?:(?:no|actually|sorry|oh|wait)\b[,. ]*)*(?:make (?:it|that)|change (?:it|that) to|let['’]?s (?:say|do)|how about|what about|better) (?=\d)/i,
      "at ",
    );
  const found = when(s, now, asked === undefined ? prior : undefined);
  // What is already on the card can be changed, but talking about something
  // else shouldn't change it.
  if (asked === undefined && prior) {
    const about = found.text.replace(
      /^(?:(?:no|actually|sorry|oh|wait|make (?:it|that)|change (?:it|that)(?: to)?|instead|better|rather|let['’]?s (?:say|do)|how about|what about|do it|and|at|on|to|please)\b[,.\s]*)+|(?:\b(?:instead|please|then|only)\b[,.?!\s]*)+$/gi,
      "",
    );
    const said =
      found.time !== undefined ||
      found.days !== undefined ||
      found.minutes !== undefined ||
      !!(found.start || found.until || found.zone || found.tomorrow);
    const rest = about.replace(/^[,.:;\s-]+|[,.?!\s]+$/g, "");
    if (!prior.prompt) {
      if (asking.test(s) && !orders.test(rest)) return;
    } else if (!said || (rest && !orders.test(rest))) return;
    if (prior.prompt && !rest) found.text = "";
    else if (prior.prompt) found.text = rest;
  }
  // A new day replaces the old one, and a new time leaves it alone.
  const moved = !!(found.days || found.start || found.tomorrow);
  const days = found.days ?? prior?.days ?? [];
  const result: Proposal = {
    days,
    time: found.time ?? prior?.time ?? "",
    tomorrow: found.tomorrow ?? (moved ? false : (prior?.tomorrow ?? false)),
    prompt:
      found.text
        .replace(/^[\s,.:;-]*(?:(?:and )?remind me\b)?/i, "")
        .replace(/^[\s,.:;-]*(?:(?:to|for|that|about)\s+)?/i, "")
        .replace(/[,.?\s]+$/, "") ||
      prior?.prompt ||
      "",
  };
  if (reminds || prior?.reminder) result.reminder = true;
  const minutes = found.minutes ?? (found.days ? undefined : prior?.minutes);
  if (minutes !== undefined) result.minutes = minutes;
  const start =
    found.start ??
    (moved && !(found.days?.length && prior?.days.length)
      ? undefined
      : prior?.start);
  if (start) result.start = start;
  const until = found.until ?? prior?.until_day;
  if (until) result.until_day = until;
  const zone = found.zone ?? prior?.zone;
  if (zone) result.zone = zone;
  if (found.problem) result.problem = found.problem;
  if (
    minutes !== undefined &&
    (!Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > 10080 ||
      days.length !== 7)
  )
    result.problem =
      "Choose an interval of one minute to one week without a weekday filter.";
  if (
    [start, until].some(
      (d) =>
        d &&
        (!Number.isFinite(Date.parse(d)) ||
          new Date(d).toISOString().slice(0, 10) !== d),
    ) ||
    (start && until && start > until)
  )
    result.problem =
      "Check the dates. Use YYYY-MM-DD and end on or after the first day.";
  try {
    if (zone) new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    result.problem =
      "Which time zone should I use? Try America/New_York or UTC.";
  }
  return result;
}
// The one moment asked for has already gone by.
export function tooLate(p: Proposal, now = new Date()) {
  if (p.problem || !p.time || p.minutes || p.days.length || !p.start) return;
  return Date.parse(p.start + "T" + p.time + "Z") <= wallNow(now, p.zone);
}
export function nextWall(p: Proposal, now = new Date()) {
  if (p.problem || !p.prompt || (!p.time && !p.minutes)) return;
  const current = wallNow(now, p.zone);
  const today = new Date(current).toISOString().slice(0, 10);
  const first =
    p.start ??
    new Date(Date.parse(today) + Number(p.tomorrow) * 86400000)
      .toISOString()
      .slice(0, 10);
  if (p.minutes) {
    const step = p.minutes * 60000;
    let base = Date.parse(first + "T" + (p.time ?? "") + "Z");
    if (!p.time)
      base = p.start || p.tomorrow ? Date.parse(first) : current + step;
    const next =
      base + Math.max(0, Math.floor((current - base) / step) + 1) * step;
    const wall = new Date(next).toISOString().slice(0, 16);
    return p.until_day && wall.slice(0, 10) > p.until_day ? undefined : wall;
  }
  for (let i = 0; i <= 7; i++) {
    const date = new Date(
      Math.max(Date.parse(first), p.days.length ? Date.parse(today) : 0) +
        i * 86400000,
    );
    const day = date.toISOString().slice(0, 10);
    if (p.until_day && day > p.until_day) return;
    const wall = day + "T" + p.time;
    if (
      Date.parse(wall + "Z") <= current ||
      (p.days.length && !p.days.includes(date.getUTCDay()))
    ) {
      if (!p.days.length && p.start) return;
      continue;
    }
    return wall;
  }
}
export function createSpecialist(text: string) {
  const m =
    /^(?:hey[, ]+)?(?:please )?(?:create|make|add) (?:a |an )?(?:new )?(?:bot|assistant|specialist) (?:called |named )?([^,.!?:]{1,40}?)(?: (?:who |that |to |for )(.+?))?[.!]?$/i.exec(
      text.trim(),
    );
  if (!m || !m[1].trim() || (m[2]?.length ?? 0) > 1200) return;
  return { name: m[1].trim(), instructions: m[2] ?? "", avatar: 2 };
}

export function moveRequest(text: string) {
  if (/^(?:please )?skip tomorrow[.!]?$/i.test(text.trim()))
    return {
      action: "skip tomorrow",
      query: "",
      time: "",
      except: -1,
      skip: true,
    };
  const match =
    /^(?:please )?(?:move|make|change|reschedule) (that|it|(?:(?:the|my) )?(?:routine|schedule|reminder)(?: .+?)?) (?:to )?(\d{1,2}(?::[0-5]\d)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*([ap]m)?(?: except (monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?)?( and skip tomorrow)?[.!]?$/i.exec(
      plainTime(text).trim(),
    );
  if (!match) return;
  const [hour, minutes = "00"] = match[2].toLowerCase().split(":");
  const h =
    Number(hour) ||
    "zero one two three four five six seven eight nine ten eleven twelve"
      .split(" ")
      .indexOf(hour);
  if (
    h > 23 ||
    (h < 0 && Number(hour) !== 0) ||
    (match[3] && (h > 12 || h < 1))
  )
    return;
  const hour24 = match[3]
    ? (h % 12) + (match[3].toLowerCase() === "pm" ? 12 : 0)
    : Math.max(0, h);
  return {
    action: "move",
    query: match[1]
      .toLowerCase()
      .replace(
        /^(?:that|it|(?:(?:the|my) )?(?:routine|schedule|reminder))\s*/,
        "",
      ),
    time: String(hour24).padStart(2, "0") + ":" + minutes,
    except: names.indexOf(match[4]?.toLowerCase().slice(0, 3)),
    skip: !!match[5],
  };
}
export function movePreview(
  r: {
    minutes?: number | null;
    until_day?: string | null;
    exceptions?: string[];
    wall: string;
    daily: boolean;
    days?: number[] | null;
    zone: string;
  },
  request: ReturnType<typeof moveRequest>,
  now = new Date(),
) {
  if (!request) return;
  if (r.minutes && request.except !== -1) return;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: r.zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const today = parts.year + "-" + parts.month + "-" + parts.day;
  const tomorrow = new Date(Date.parse(today + "T00:00Z") + 86400000)
    .toISOString()
    .slice(0, 10);
  const days = r.daily
    ? (r.days ?? [0, 1, 2, 3, 4, 5, 6]).filter((n) => n !== request.except)
    : null;
  if (
    (!days && (request.except !== -1 || request.skip)) ||
    (days && !days.length)
  )
    return;
  const exceptions = [
    ...new Set([
      ...(r.exceptions ?? []).filter((day) => day >= today),
      ...(request.skip ? [tomorrow] : []),
    ]),
  ];
  if (exceptions.length > 32) return;
  if (r.minutes && !request.time) {
    // Advance on the original wall-time grid even when the period isn't a divisor of a day.
    const start = Date.parse(r.wall.slice(0, 16) + "Z"),
      period = r.minutes * 60000;
    let limit =
      Date.parse(today + "T" + parts.hour + ":" + parts.minute + "Z") + 60000;
    for (let i = 0; i <= exceptions.length; i++) {
      const t =
        start + Math.max(0, Math.ceil((limit - start) / period)) * period;
      const wall = new Date(t).toISOString().slice(0, 16);
      if (r.until_day && wall.slice(0, 10) > r.until_day) return;
      if (!exceptions.includes(wall.slice(0, 10)))
        return { wall, days: null, exceptions };
      limit = Date.parse(wall.slice(0, 10) + "T00:00Z") + 86400000;
    }
    return;
  }
  const first = Math.max(
    Date.parse(today + "T00:00Z"),
    Date.parse(r.wall.slice(0, 10) + "T00:00Z"),
  );
  if (!r.daily && r.wall.slice(0, 10) < today) return;
  for (let i = 0; i <= (r.daily ? 245 : 0); i++) {
    const date = new Date(first + i * 86400000);
    const day = date.toISOString().slice(0, 10),
      wall = day + "T" + (request.time || r.wall.slice(11, 16));
    if (r.until_day && day > r.until_day) return;
    if (
      (days && !days.includes(date.getUTCDay())) ||
      exceptions.includes(day) ||
      wall <= today + "T" + parts.hour + ":" + parts.minute
    )
      continue;
    return {
      wall,
      days: days?.length === 7 ? null : days,
      ...(exceptions.length || r.exceptions ? { exceptions } : {}),
    };
  }
}

export function teachingRequest(text: string) {
  const m =
    /^(?:please )?watch me (.{1,80}?)(?:,? (?:then |and )?(?:do (?:it|that) )?(every (?:weekday|day|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?: at .+)?))?[.!]?$/i.exec(
      text.trim(),
    );
  if (!m) return;
  return { name: m[1], schedule: m[2] ? propose(m[2]) : undefined };
}

// A narrow exception to the review card. No remote destination or arguments.
export function localClockRequest(text: string) {
  return /^(?:please )?(?:use|run) (?:the )?workspace clock to (?:tell me|check|show me|get) (?:the |today['’]s |current |local )*(?:date|time|day|year|time zone|what time it is)[.?!]?$/i.test(
    text.trim(),
  );
}

// Compare calendar dates, not elapsed hours, so the clock change does not break a pattern.
export function repeatedSchedule(
  prompt: string,
  times: string[],
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Proposal | undefined {
  if (times.length < 3) return;
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const recent = times.slice(0, 3).map((time) => {
    const parts = Object.fromEntries(
      format.formatToParts(new Date(time)).map((p) => [p.type, p.value]),
    );
    return {
      date: Date.UTC(+parts.year, +parts.month - 1, +parts.day) / 86400000,
      minute: +parts.hour * 60 + +parts.minute,
    };
  });
  const gap = recent[0].date - recent[1].date;
  if (![1, 7].includes(gap) || recent[1].date - recent[2].date !== gap) return;
  const mins = recent.map((r) => r.minute).sort((a, b) => a - b);
  if (mins[2] - mins[0] > 30) return;
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    prompt,
    days:
      gap === 1
        ? [0, 1, 2, 3, 4, 5, 6]
        : [new Date(recent[0].date * 86400000).getUTCDay()],
    time: pad(Math.floor(mins[1] / 60)) + ":" + pad(mins[1] % 60),
    tomorrow: false,
    zone,
  };
}
