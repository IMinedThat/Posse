import { useEffect, useRef, type PointerEvent } from "react";
export function usePlacement(
  move: (source: string, target: string, after: boolean) => void,
  folder: (key: string, name: string) => void,
) {
  const cleanup = useRef(() => {});
  useEffect(() => () => cleanup.current(), []);
  return (key: string, fixed = false) => ({
    "data-placement": key,
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      if (fixed) return;
      if (e.button !== 0 || e.ctrlKey || !e.isPrimary) return;
      cleanup.current();
      const node = e.currentTarget,
        pane = node.closest<HTMLElement>(".roster")!;
      let ghost: HTMLDivElement | undefined;
      let dest: HTMLElement | null = null,
        after = false,
        drag = false,
        raf = 0,
        y = e.clientY,
        x = e.clientX;
      const stop = () => {
        cancelAnimationFrame(raf);
        ghost?.remove();
        if (node.hasPointerCapture(e.pointerId))
          node.releasePointerCapture(e.pointerId);
        dest?.removeAttribute("data-drop");
        node.removeAttribute("data-moving");
        window.removeEventListener("pointermove", track);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", stop);
        window.removeEventListener("blur", stop);
        window.removeEventListener("keydown", escape);
        cleanup.current = () => {};
      };
      function escape(ev: KeyboardEvent) {
        if (ev.key !== "Escape") return;
        // It ends the drag and leaves whatever else is open.
        ev.preventDefault();
        stop();
      }
      function tick() {
        if (!node.isConnected) {
          stop();
          return;
        }
        if (ghost)
          ghost.style.transform =
            "translate3d(" +
            Math.max(4, Math.min(x + 10, innerWidth - ghost.offsetWidth - 4)) +
            "px," +
            Math.max(
              4,
              Math.min(y + 10, innerHeight - ghost.offsetHeight - 4),
            ) +
            "px,0)";
        const r = pane.getBoundingClientRect();
        if (y < r.top + 28) pane.scrollTop -= 7;
        if (y > r.bottom - 28) pane.scrollTop += 7;
        dest?.removeAttribute("data-drop");
        dest =
          document
            .elementFromPoint(x, y)
            ?.closest<HTMLElement>("[data-placement],[data-folder]") ?? null;
        if (dest && dest !== node) {
          const rect = dest.getBoundingClientRect();
          after = y > rect.top + rect.height / 2;
          dest.dataset.drop = after ? "after" : "before";
        }
        raf = requestAnimationFrame(tick);
      }
      function track(ev: globalThis.PointerEvent) {
        if (ev.pointerId !== e.pointerId) return;
        x = ev.clientX;
        y = ev.clientY;
        if (drag || Math.hypot(x - e.clientX, y - e.clientY) < 6) return;
        drag = true;
        ghost = document.createElement("div");
        ghost.className = "bot-drag";
        ghost.setAttribute("aria-hidden", "true");
        const face = node.querySelector(".face")?.cloneNode(true);
        if (face) ghost.appendChild(face);
        const label = document.createElement("span");
        label.textContent = node.dataset.botName ?? "";
        ghost.appendChild(label);
        pane.closest("main")!.appendChild(ghost);
        node.dataset.moving = "true";
        // The pointer may have left the WebKit view before delivery.
        // Window listeners still handle release and cancellation.
        try {
          node.setPointerCapture(ev.pointerId);
        } catch (error) {
          if (!(
            error instanceof DOMException && error.name === "NotFoundError"
          )) {
            stop();
            throw error;
          }
        }
        tick();
      }
      function end(ev: globalThis.PointerEvent) {
        if (ev.pointerId !== e.pointerId) return;
        if (drag) {
          cancelAnimationFrame(raf);
          x = ev.clientX;
          y = ev.clientY;
          tick();
          const suppress = (click: MouseEvent) => {
            click.preventDefault();
            click.stopPropagation();
          };
          window.addEventListener("click", suppress, {
            once: true,
            capture: true,
          });
          setTimeout(
            () => window.removeEventListener("click", suppress, true),
            0,
          );
          if (dest?.dataset.folder) folder(key, dest.dataset.folder);
          else if (dest?.dataset.placement && dest !== node)
            move(key, dest.dataset.placement, after);
        }
        stop();
      }
      cleanup.current = stop;
      window.addEventListener("pointermove", track);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", stop);
      window.addEventListener("blur", stop);
      window.addEventListener("keydown", escape);
    },
  });
}
