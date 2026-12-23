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
};
const names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// "9 p.m." means 9 pm. Speech recognition writes it with the dots.
const plainTime = (text: string) =>
  text.replace(/(\d)\s*([ap])\.\s?m\b\.?/gi, "$1 $2m");
export function propose(text: string, prior?: Proposal): Proposal | undefined {
  let s = plainTime(text)
    .trim()
    .replace(/^(?:hey[,!]?\s+)?(?:please\s+)?(?:can you\s+)?/i, "");
  if (/^(?:["“‘'`]|explain |how |do not |don.t |never |show me how )/i.test(s))
    return;
  if (
    !prior &&
    !/^(?:(?:set up|create|schedule|make|start) (?:a |an )?(?:(?:daily|weekly) )?(?:routine|reminder)\b|remind me\b|every(?: (?:[0-9]+ )?(?:minutes?|hours?)| day| weekday| morning| (?:mon|tue|wed|thu|fri|sat|sun)\w*)\b|daily\b|weekdays\b|tomorrow at\b)/i.test(
      s,
    )
  )
    return;
  let days = prior?.days ?? [],
    tomorrow = prior?.tomorrow ?? false,
    time = prior?.time ?? "";
  s = s.replace(
    /^(?:(?:set up|create|schedule|make|start) (?:a |an )?(?:(daily|weekly) )?(?:routine|reminder)|remind me)\b/i,
    "$1 ",
  );
  let minutes = prior?.minutes,
    start = prior?.start,
    until_day = prior?.until_day,
    zone = prior?.zone;
  s = s.replace(/\bevery (?:(\d+) )?(minute|hour)s?\b/i, (_, amount, unit) => {
    minutes = Number(amount ?? 1) * (unit.toLowerCase() === "hour" ? 60 : 1);
    days = [0, 1, 2, 3, 4, 5, 6];
    return "";
  });
  s = s.replace(
    /\b(starting|from|on|through|until|ending) (20\d\d-\d\d-\d\d)\b/gi,
    (_, key, date) => {
      if (/^(through|until|ending)$/i.test(key)) until_day = date;
      else start = date;
      return "";
    },
  );
  s = s.replace(
    /(?:\bin\s+|\btime zone\s+|\b)(UTC|(?:America|Pacific|Asia|Europe|Australia|Africa|Atlantic|Indian|Antarctica|Arctic|Etc)\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)?)\b/,
    (match, raw) => {
      zone = raw;
      return "";
    },
  );
  s = s.replace(
    /\b(every day|every morning|daily|every weekday[s]?|weekdays|tomorrow|today|once)\b/i,
    (value) => {
      const v = value.toLowerCase();
      tomorrow = v === "tomorrow";
      days = v.includes("weekday")
        ? [1, 2, 3, 4, 5]
        : /today|tomorrow|once/.test(v)
          ? []
          : [0, 1, 2, 3, 4, 5, 6];
      return "";
    },
  );
  s = s.replace(
    /\b(?:every|on) ((?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?(?:(?:, | and )(?=(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)))?)+)\b/i,
    (_, v: string) => {
      days = names.flatMap((n, i) => (v.toLowerCase().includes(n) ? [i] : []));
      return "";
    },
  );
  s = s.replace(
    /\bexcept (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?\b/i,
    (_, d: string) => {
      days = days.filter((n) => names[n] !== d.toLowerCase().slice(0, 3));
      return "";
    },
  );
  s = s.replace(
    /(?:\bat\s+|^\s*|(?=\b\d{1,2}(?::\d\d)?\s*[ap]m\b))(\d{1,2})(?::([0-5]\d))?\s*([ap]m)?\b(?!:)/i,
    (match, h, m, mer) => {
      if (!mer && !m && !/at/i.test(match) && s.trim() !== match.trim())
        return match;
      if (+h > 23 || (mer && (+h === 0 || +h > 12))) return match;
      time =
        String(
          mer ? (+h % 12) + (mer.toLowerCase() === "pm" ? 12 : 0) : +h,
        ).padStart(2, "0") +
        ":" +
        (m ?? "00");
      return "";
    },
  );
  s = s
    .trim()
    .replace(/^[,.:\s-]*(?:(?:to|for|that)\s+)?/i, "")
    .replace(/[,.?\s]+$/, "");
  const result: Proposal = {
    days,
    time,
    tomorrow,
    prompt: s || prior?.prompt || "",
  };
  if (minutes !== undefined) result.minutes = minutes;
  if (start) result.start = start;
  if (until_day) result.until_day = until_day;
  if (zone) result.zone = zone;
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
    [start, until_day].some(
      (d) =>
        d &&
        (!Number.isFinite(Date.parse(d)) ||
          new Date(d).toISOString().slice(0, 10) !== d),
    ) ||
    (start && until_day && start > until_day)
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
export function nextWall(p: Proposal, now = new Date()) {
  if (p.problem || !p.prompt || (!p.time && !p.minutes)) return;
  const local = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: p.zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  const today = local.year + "-" + local.month + "-" + local.day;
  const current = Date.parse(
    today + "T" + local.hour + ":" + local.minute + "Z",
  );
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
