import { LocateFixed, X } from "lucide-react";

export const seen = () => document.visibilityState === "visible";
// The small bar that is left while someone uses their Mac in between.
export function PointRest({
  label = "Point",
  children,
  back,
  close,
}: {
  label?: string;
  children: string;
  back: () => void;
  close: () => void;
}) {
  return (
    <div className="point-chat point-rest">
      <button type="button" className="white" autoFocus onClick={back}>
        <LocateFixed />
        {label}
      </button>
      <small role="status">{children}</small>
      <button
        type="button"
        aria-label="Stop pointing"
        title="Stop pointing"
        onClick={close}
      >
        <X />
      </button>
    </div>
  );
}
