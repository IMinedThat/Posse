// Reads when something should happen from everyday words: "in 20 minutes",
// "next Monday at ten", "every morning at 8", "9am Tokyo time". Whatever it
// understands is taken out, so what's left is the thing to do.
export type When = {
  text: string;
  time?: string;
  days?: number[];
  // One date, or the first day of something that repeats.
  start?: string;
  until?: string;
  tomorrow?: boolean;
  minutes?: number;
  zone?: string;
  // It asks for something Posse can't repeat yet.
  problem?: string;
};
const names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const weekday = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const month =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const numbers: Record<string, number> = Object.fromEntries(
  "zero one two three four five six seven eight nine ten eleven twelve"
    .split(" ")
    .map((w, i) => [w, i]),
);
Object.assign(numbers, {
  a: 1,
  an: 1,
  other: 2,
  "a couple of": 2,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  "forty-five": 45,
  sixty: 60,
  ninety: 90,
  "half an": 0.5,
  "half a": 0.5,
  half: 0.5,
});
const spoken = Object.keys(numbers)
  .sort((a, b) => b.length - a.length)
  .join("|");
const amount = (s: string) =>
  numbers[s.toLowerCase().replace("forty five", "forty-five")] ?? Number(s);

// Cities and names people use that aren't in the time zone list itself.
const places: Record<string, string> = {
  utc: "UTC",
  gmt: "UTC",
  eastern: "America/New_York",
  central: "America/Chicago",
  mountain: "America/Denver",
  pacific: "America/Los_Angeles",
  boston: "America/New_York",
  miami: "America/New_York",
  washington: "America/New_York",
  atlanta: "America/New_York",
  "new york city": "America/New_York",
  dallas: "America/Chicago",
  houston: "America/Chicago",
  austin: "America/Chicago",
  "san francisco": "America/Los_Angeles",
  seattle: "America/Los_Angeles",
  "las vegas": "America/Los_Angeles",
  "san diego": "America/Los_Angeles",
  uk: "Europe/London",
  barcelona: "Europe/Madrid",
  munich: "Europe/Berlin",
  hamburg: "Europe/Berlin",
  frankfurt: "Europe/Berlin",
  milan: "Europe/Rome",
  geneva: "Europe/Zurich",
  kyiv: "Europe/Kiev",
  delhi: "Asia/Kolkata",
  mumbai: "Asia/Kolkata",
  bangalore: "Asia/Kolkata",
  india: "Asia/Kolkata",
  beijing: "Asia/Shanghai",
  osaka: "Asia/Tokyo",
  japan: "Asia/Tokyo",
  "buenos aires": "America/Argentina/Buenos_Aires",
  "rio de janeiro": "America/Sao_Paulo",
};
for (const zone of Intl.supportedValuesOf("timeZone"))
  if (zone.includes("/"))
    places[zone.split("/").pop()!.replaceAll("_", " ").toLowerCase()] ??= zone;
const short: Record<string, string> = {
  ET: "eastern",
  EST: "eastern",
  EDT: "eastern",
  CT: "central",
  CST: "central",
  CDT: "central",
  MT: "mountain",
  MST: "mountain",
  MDT: "mountain",
  PT: "pacific",
  PST: "pacific",
  PDT: "pacific",
  GMT: "gmt",
  BST: "london",
  CET: "paris",
  CEST: "paris",
  JST: "tokyo",
  IST: "kolkata",
};
places.kolkata ??= "Asia/Kolkata";

const day = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
// The date and time on the wall in a zone, as if it were UTC.
export function wallNow(now: Date, zone?: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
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
  return Date.parse(
    `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00.000Z`,
  );
}

export function when(
  text: string,
  now = new Date(),
  prior?: { time: string; days: number[]; zone?: string },
): When {
  const out: When = { text };
  let s = text;
  const take = (
    pattern: RegExp,
    use: (...m: string[]) => string | false | void,
  ) => {
    s = s.replace(pattern, (...m) => {
      const kept = use(...(m as string[]));
      return kept === false ? m[0] : (kept ?? " ");
    });
  };

  // Where the clock is.
  take(
    /(?:\bin\s+|\btime zone\s+|\b)(UTC|(?:America|Pacific|Asia|Europe|Australia|Africa|Atlantic|Indian|Antarctica|Arctic|Etc)\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)?)\b/,
    (_, zone) => void (out.zone = zone),
  );
  const clocky =
    "(\\d\\s?(?:[ap]m)?|noon|midnight|morning|evening|afternoon|night|every day|weekdays?)";
  take(
    new RegExp(
      clocky +
        ",? (?:in |by |on )?((?:[A-Z][\\p{L}.]+ ?){1,3}|eastern |central |mountain |pacific )(?:standard |daylight )?time\\b",
      "u",
    ),
    (_, before, place) => {
      const zone =
        places[place.trim().toLowerCase().replace(/\./g, "")] ??
        places[place.trim().toLowerCase().split(" ").slice(1).join(" ")];
      if (!zone) return false;
      out.zone = zone;
      return before + " ";
    },
  );
  take(
    new RegExp(
      "(\\d\\s?(?:[ap]m)?|noon|midnight) (" +
        Object.keys(short).join("|") +
        ")\\b",
    ),
    (_, before, zone) => {
      out.zone = places[short[zone]];
      return before + " ";
    },
  );
  let zone = out.zone ?? prior?.zone;
  try {
    if (zone) new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    zone = undefined; // propose() asks which one was meant.
  }
  const current = wallNow(now, zone);
  const today = iso(current);
  const coming = (n: number) => {
    const ahead = (n - new Date(current).getUTCDay() + 7) % 7 || 7;
    return iso(Date.parse(today) + ahead * day);
  };

  // Kinds of repeating that can't be kept honestly.
  take(
    /\b(?:every|each) (?:(?:other|second|two|three|four|\d+) )?(?:months?|years?|quarters?)\b|\b(?:monthly|yearly|annually|quarterly|biweekly|fortnightly)\b|\bevery (?:other|second|two|three|four|\d+) (?:days?|weeks?|weekdays?|fortnights?|(?:mon|tue|wed|thu|fri|sat|sun)\w*)\b|\bevery fortnight\b/i,
    () =>
      void (out.problem =
        "I can repeat things every few minutes or hours, every day, or on days of the week. Which of those should I use?"),
  );

  // Every so often.
  take(
    new RegExp(
      "\\b(?:every|each) (?:(\\d+|" + spoken + ") )?(minute|hour)s?\\b",
      "i",
    ),
    (_, n, unit) => {
      out.minutes =
        (n ? amount(n) : 1) * (unit.toLowerCase() === "hour" ? 60 : 1);
      out.days = [0, 1, 2, 3, 4, 5, 6];
    },
  );
  take(/\bhourly\b/i, () => {
    out.minutes = 60;
    out.days = [0, 1, 2, 3, 4, 5, 6];
  });

  // From now.
  const from =
    "\\b(?:in|after)(?: about| around)? (\\d+(?:\\.5)?|" +
    spoken +
    ") (minute|min|hour|hr|day|week)s?( and a half)?(?: from now)?\\b(?! (?:of|late|early)\\b)";
  take(new RegExp(from, "i"), (_, n, unit, half) => {
    const size = amount(n) + (half ? 0.5 : 0);
    if (!Number.isFinite(size)) return false;
    if (/^[dw]/i.test(unit)) {
      const ahead = Math.round(size * (/^w/i.test(unit) ? 7 : 1));
      if (ahead > 730) return false;
      out.start = iso(Date.parse(today) + ahead * day);
    } else {
      const ahead = size * (/^h/i.test(unit) ? 3600000 : 60000);
      if (ahead > 366 * day) return false;
      // The next whole minute, so it's never early.
      const rest = now.getTime() % 60000;
      // On the real clock, since an hour can be skipped or repeated.
      const then = new Date(
        wallNow(
          new Date(now.getTime() + ahead + (rest ? 60000 - rest : 0)),
          zone,
        ),
      ).toISOString();
      out.start = then.slice(0, 10);
      out.time = then.slice(11, 16);
    }
    out.days = [];
  });

  // Dates.
  const dated = (key: string, date: string) => {
    if (/^(?:through|until|till|ending)$/i.test(key)) out.until = date;
    else out.start = date;
    if (/^(?:on|by)$/i.test(key) && !out.days) out.days = [];
  };
  take(
    /\b(starting(?: on)?|from|on|by|through|until|till|ending) (20\d\d-\d\d-\d\d)\b/gi,
    (_, key, date) => dated(key.split(" ")[0], date),
  );
  const named = (n: string, m: string, y?: string) => {
    const index = months.indexOf(m.toLowerCase().slice(0, 3));
    const make = (year: number) =>
      `${year}-${String(index + 1).padStart(2, "0")}-${n.padStart(2, "0")}`;
    if (y) return make(Number(y));
    const this_ = make(Number(today.slice(0, 4)));
    return this_ >= today ? this_ : make(Number(today.slice(0, 4)) + 1);
  };
  const key = "\\b(starting(?: on)?|from|on|by|until|till|through) ";
  const nth = "(\\d{1,2})(?:st|nd|rd|th)?";
  const year = "(?:,? (20\\d\\d))?";
  take(
    new RegExp(key + "(?:the )?" + month + "\\.? " + nth + year + "\\b", "gi"),
    (_, k, m, n, y) => dated(k.split(" ")[0], named(n, m, y)),
  );
  take(
    new RegExp(
      key + "(?:the )?" + nth + "(?: of)? " + month + year + "\\b",
      "gi",
    ),
    (_, k, n, m, y) => dated(k.split(" ")[0], named(n, m, y)),
  );
  take(
    /\b(on|by|until|till) the (\d{1,2})(?:st|nd|rd|th)\b(?! (?:floor|street|avenue|time|page))/i,
    (_, k, n) => {
      if (+n < 1 || +n > 31) return false;
      for (let i = 0; i < 12; i++) {
        const d = new Date(
          Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 + i, +n),
        );
        if (d.getUTCDate() === +n && iso(+d) >= today) return dated(k, iso(+d));
      }
    },
  );

  // Days, and the half of the day they name.
  let without: number | undefined;
  take(
    new RegExp("\\bexcept (?:on )?(" + weekday + ")s?\\b", "i"),
    (_, d) => void (without = names.indexOf(d.toLowerCase().slice(0, 3))),
  );
  let half = "";
  let late = false;
  const part = (p?: string) => {
    if (p) half = /morning/i.test(p) ? "am" : "pm";
  };
  take(/\btonight\b|\bthis evening\b/i, (m) => {
    half = "pm";
    late = /tonight/i.test(m);
    out.days = [];
    out.start = today;
  });
  take(
    /\b(?:(tomorrow)|this|today)(?: (morning|afternoon|evening|night))\b/i,
    (_, next, p) => {
      part(p);
      out.days = [];
      if (next) out.tomorrow = true;
      else out.start = today;
    },
  );
  const several = `(?:${weekday}s?(?:(?:, and |, | and | & )(?=${weekday}))?)+`;
  take(
    new RegExp(
      `\\b(?:(every|each)|on|next|this(?: coming)?|coming) (${several})(?: (morning|afternoon|evening|night)s?)?\\b|\\b(${weekday})(?= at \\w)`,
      "i",
    ),
    (_, every, several, p, alone) => {
      part(p);
      const list = several ?? alone;
      const found = names.flatMap((n, i) =>
        new RegExp("\\b" + n, "i").test(list) ? [i] : [],
      );
      // "On Friday" is one Friday. "On Fridays" is every one, and so is
      // a change to something that already repeats.
      if (
        every ||
        found.length > 1 ||
        /days\b/i.test(list) ||
        prior?.days.length
      )
        out.days = found;
      else {
        out.days = [];
        out.start = coming(found[0]);
      }
    },
  );
  take(
    /\b(?:every|each) (?:single )?(day|weekday|weekend|morning|evening|night|afternoon)s?(?: (morning|afternoon|evening|night))?\b|\b(daily|nightly)\b|\b(?:on )?(weekdays|weekends)\b/i,
    (m, unit, p, alone, plain) => {
      const word = (unit ?? alone ?? plain).toLowerCase();
      if (/morning|evening|night|afternoon/.test(word)) part(word);
      part(p);
      out.days = /weekday/.test(word)
        ? [1, 2, 3, 4, 5]
        : /weekend/.test(word)
          ? [0, 6]
          : [0, 1, 2, 3, 4, 5, 6];
    },
  );
  take(/\b(tomorrow|today|once)\b/i, (_, word) => {
    if (/tomorrow/i.test(word)) out.tomorrow = true;
    if (/today/i.test(word)) out.start = today;
    out.days = [];
  });
  if (without !== undefined)
    out.days = (out.days ?? prior?.days ?? []).filter((n) => n !== without);
  // "in the morning" is the next one.
  take(/\b(?:in the|at) (morning|afternoon|evening|night)\b/i, (_, p) =>
    part(p),
  );

  // The clock.
  const set = (h: number, m = "00") =>
    (out.time = String(h).padStart(2, "0") + ":" + m);
  if (!out.time)
    take(/\b(?:at |by |around )?(?:(noon|midday)|(midnight))\b/i, (_, noon) => {
      if (noon) return void set(12);
      set(0);
      // Midnight tonight is the first minute of tomorrow.
      if (late) {
        delete out.start;
        out.tomorrow = true;
      }
    });
  const words = Object.keys(numbers).slice(1, 13).join("|");
  take(
    new RegExp(
      "\\b(?:(half)|(a )?quarter) (past|to) (\\d{1,2}|" + words + ")\\b",
      "i",
    ),
    (_, h, _a, side, hour) => {
      const n = amount(hour);
      if (h && /to/i.test(side)) return false;
      return /to/i.test(side)
        ? (n === 1 ? 12 : n - 1) + ":45"
        : n + (h ? ":30" : ":15");
    },
  );
  take(
    new RegExp(
      "\\b(at |around |by )(" +
        words +
        ")(?:[ -](fifteen|thirty|forty[ -]five))?\\b",
      "i",
    ),
    (_, at, h, m) => at + amount(h) + (m ? ":" + amount(m) : ""),
  );
  take(/(\d)\s?o['’]?clock\b/i, (_, d) => d);
  const at = "(?:\\b(?:at|by|around)\\s+(?:about\\s+)?)";
  const read = (match: string, h: string, m?: string, mer?: string) => {
    if (+h > 23 || (mer && (+h === 0 || +h > 12))) return false;
    const repeats = !!out.problem || !!(out.days ?? prior?.days)?.length;
    let hour = +h;
    const side =
      mer?.toLowerCase() ||
      half ||
      // A new time for the same thing stays in its half of the day.
      (prior?.time &&
        (+prior.time.slice(0, 2) >= 12
          ? "pm"
          : hour > 5 || +prior.time.slice(0, 2) <= 5
            ? "am"
            : "")) ||
      "";
    if (mer || (side && hour > 0 && hour <= 12 && !h.startsWith("0")))
      hour = (hour % 12) + (side === "pm" ? 12 : 0);
    // Few people mean four in the morning, so a bare "at 4" is the afternoon.
    else if (!h.startsWith("0") && hour >= 1 && hour <= 5) hour += 12;
    // Nor a time that already went by when the same one is still ahead.
    else if (
      !h.startsWith("0") &&
      !repeats &&
      !out.tomorrow &&
      (!out.start || out.start === today) &&
      hour < 12 &&
      Date.parse(`${today}T${h.padStart(2, "0")}:${m ?? "00"}Z`) <= current &&
      Date.parse(`${today}T${hour + 12}:${m ?? "00"}Z`) > current
    )
      hour += 12;
    if (late && hour < 5) {
      delete out.start;
      out.tomorrow = true;
    }
    set(hour, m);
  };
  if (!out.time)
    // The clearest time wins: with am or pm, then with minutes, then "at 5".
    for (const pattern of [
      `(?:${at}|\\b)(\\d{1,2})(?::([0-5]\\d))?\\s*([ap]m)\\b`,
      `(?:${at}|^\\s*|\\s)(\\d{1,2}):([0-5]\\d)()\\b(?!:)`,
      `(?:${at})(\\d{1,2})()()\\b(?![:.]\\d)`,
      `^\\s*(\\d{1,2})()()\\s*$`,
    ]) {
      take(new RegExp(pattern, "i"), (m, h, min, mer) => {
        const missed = read(m, h, min || undefined, mer || undefined);
        return missed === false ? false : " ";
      });
      if (out.time) break;
    }
  // "Tomorrow morning" without a time still means the morning.
  if (!out.time && !prior?.time && half && !out.days?.length)
    out.time = half === "am" ? "09:00" : late ? "20:00" : "";
  if (!out.time) delete out.time;
  out.text = s
    .replace(/[^\S\n]{2,}/g, " ")
    .replace(/ +([,.?!])/g, "$1")
    .trim();
  return out;
}
