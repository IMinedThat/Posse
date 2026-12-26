import { X } from "lucide-react";

// What someone pointed at, by the names it has on their screen.
export type Pointed = { app: string; label: string; icon?: string };
// Goes with its picture into the message box and nowhere else.
export const pointed = new WeakMap<File, Pointed>();

export const titleOf = ({ app, label }: Pointed) =>
  label || (app ? app + " window" : "Part of the screen");
export const nameOf = (what: Pointed) =>
  what.label && what.app ? `“${what.label}” in ${what.app}` : titleOf(what);
// The bot reads this name beside the picture, so it says the same as the chip.
export const fileName = (what: Pointed, type: string) =>
  (what.label && what.app ? `${what.label} in ${what.app}` : titleOf(what))
    .replace(/[\p{Cc}\p{Cf}\/\\\s]+/gu, " ")
    .trim()
    .slice(0, 150) + (type === "image/png" ? ".png" : ".jpg");

export function PointedChip({
  what,
  look,
  local,
  remove,
}: {
  what: Pointed;
  look?: string;
  local: boolean;
  remove: () => void;
}) {
  const title = titleOf(what);
  return (
    <div className="point-chip">
      <details>
        <summary title={nameOf(what) + ". Show what goes along."}>
          {/* The picture itself, so nobody has to open it to know it's right. */}
          {look && <img className="point-look" src={look} alt="" />}
          {what.icon ? <img src={what.icon} alt="" /> : null}
          <b>{title}</b>
          {what.label && what.app && <small>{what.app}</small>}
        </summary>
        {look && <img src={look} alt={"Picture of " + title} />}
        <small>
          {local
            ? "Your bot gets this name and the words in this picture."
            : "Your bot gets this name and this picture."}{" "}
          Nothing else on your screen, and nothing before you send.
        </small>
      </details>
      <button
        type="button"
        aria-label={"Remove " + title}
        title="Remove"
        onClick={(e) => {
          // This button goes with it, and the keys belong to the message.
          e.currentTarget
            .closest(".composer")
            ?.querySelector("textarea")
            ?.focus({ preventScroll: true });
          remove();
        }}
      >
        <X />
      </button>
    </div>
  );
}
