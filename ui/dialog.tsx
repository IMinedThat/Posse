import { useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft, X } from "lucide-react";

// One shell for modal dialogs and for the docked computer. Changing between
// the two is layout only: children stay mounted, so a live session survives.
export function Dialog({
  label,
  shade = "",
  large,
  docked,
  start = ".close",
  back,
  close,
  children,
}: {
  label: string;
  shade?: string;
  large?: boolean;
  // Beside the chat instead of over it. The rest of the window stays usable.
  docked?: boolean;
  start?: string;
  back?: () => void;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<Element>(null);
  useEffect(() => {
    opener.current = document.activeElement;
  }, []);
  useEffect(() => {
    if (docked) return;
    const shell = ref.current!.parentElement!;
    const rest = [...shell.parentElement!.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== shell,
    );
    // Another dialog may already have set some of these aside.
    const before = rest.map((el) => el.inert);
    for (const el of rest) el.inert = true;
    return () => rest.forEach((el, i) => (el.inert = before[i]));
  }, [docked]);
  // A docked panel never takes the cursor away from the composer.
  useEffect(() => {
    if (!docked && !ref.current!.contains(document.activeElement))
      ref.current!.querySelector<HTMLElement>(start)?.focus();
  }, [docked]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else ref.current!.querySelector<HTMLElement>(start)?.focus();
  }, [label]);
  // Declared last so the opener is no longer inert when focus returns to it.
  useEffect(
    () => () => {
      if (
        document.activeElement === document.body &&
        opener.current instanceof HTMLElement
      )
        opener.current.focus({ preventScroll: true });
    },
    [],
  );
  return (
    <div className={"shade " + shade} onClick={close}>
      <div
        ref={ref}
        role="dialog"
        aria-modal={docked ? undefined : true}
        aria-label={label}
        className={large ? "large" : ""}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (docked || e.key !== "Tab") return;
          const items = [
            ...e.currentTarget.querySelectorAll<HTMLElement>(
              "button:enabled,input:enabled,select:enabled,textarea:enabled,a[href],summary,img[tabindex='0']",
            ),
          ].filter((el) => el.getClientRects().length);
          const edge = e.shiftKey ? items[0] : items.at(-1);
          if (document.activeElement === edge) {
            e.preventDefault();
            (e.shiftKey ? items.at(-1) : items[0])?.focus();
          }
        }}
      >
        <button className="close" aria-label="Close" onClick={close}>
          <X />
        </button>
        {back && (
          <button className="close back" aria-label="Go back" onClick={back}>
            <ChevronLeft />
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
