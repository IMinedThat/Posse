// How a schedule reads everywhere: the card in chat, its receipt and Activity.
type Timing = {
  wall: string;
  daily?: boolean;
  days?: number[] | null;
  minutes?: number | null;
};
const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// Wall times carry no zone, so they are read and printed as UTC.
const at = (wall: string) =>
  new Date(wall.length > 10 ? wall.slice(0, 16) + "Z" : wall);
export const clock = (wall: string) =>
  at(wall).toLocaleTimeString(undefined, {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
  });
export const day = (wall: string) =>
  at(wall).toLocaleDateString(undefined, {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year:
      wall.slice(0, 4) === String(new Date().getFullYear())
        ? undefined
        : "numeric",
  });
// What happened to a schedule, as the controller recorded it in the chat.
export type Change = Timing & { op: string; name: string; skipped?: string };
export function outcome(recorded: string | Change) {
  let change: Change;
  try {
    change = typeof recorded === "string" ? JSON.parse(recorded) : recorded;
  } catch {
    return "Schedule updated";
  }
  const { op, name, skipped, minutes } = change;
  if (op === "added") return "Scheduled · " + cadence(change);
  if (op === "undone") return "Schedule change undone";
  if (op === "moved") return name + " moved to " + cadence(change);
  if (op === "skipped" && skipped)
    return (
      name +
      " skips " +
      day(skipped) +
      (minutes && skipped.length > 10 ? " at " + clock(skipped) : "")
    );
  return name + " " + (/^(paused|resumed|deleted)$/.test(op) ? op : "updated");
}
export function cadence({ wall, daily, days, minutes }: Timing) {
  if (minutes) {
    const hours = minutes / 60;
    return Number.isInteger(hours)
      ? "Every " + (hours === 1 ? "hour" : hours + " hours")
      : "Every " + (minutes === 1 ? "minute" : minutes + " minutes");
  }
  const picked = [...(days ?? [])].sort().join("");
  const when =
    picked === "12345"
      ? "Weekdays"
      : picked === "06"
        ? "Weekends"
        : picked && picked.length < 7
          ? [...picked].map((n) => names[+n]).join(", ")
          : picked || daily
            ? "Every day"
            : day(wall);
  return when + " at " + clock(wall);
}
