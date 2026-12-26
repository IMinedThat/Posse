import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  Pin,
  Mail,
  Palette,
  ImagePlus,
  Copy,
  Folder,
  ArrowUp,
  ArrowDown,
  Star,
  Archive,
  Pause,
  Bell,
  BellOff,
  AlarmClock,
  ChevronRight,
  ChevronLeft,
  Ellipsis,
  Pencil,
  Info,
  Monitor,
  Search,
  Trash2,
  Upload,
} from "lucide-react";

export function MarketplaceIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="2" />
      <rect x="14" y="3" width="7" height="7" rx="2" />
      <rect x="3" y="14" width="7" height="7" rx="2" />
      <path d="M14 17.5h7m-3.5-3.5v7" />
    </svg>
  );
}
export type Anchor = {
  key: string;
  x: number;
  y: number;
  // Open upward from here when there is no room below a button.
  above?: number;
  source: HTMLElement;
  // Opened from the chat on a phone, where these have no buttons.
  extra?: ("Details" | "Share chat" | "Watch screen")[];
};
export function menuTrigger(key: string, open: (a: Anchor) => void) {
  function trigger(e: MouseEvent | KeyboardEvent, x = 0, y = 0) {
    e.preventDefault();
    const source = e.currentTarget as HTMLElement;
    const rect = source.getBoundingClientRect();
    source.focus({ preventScroll: true });
    open({ key, source, x: x || rect.left + 22, y: y || rect.bottom });
  }
  return {
    "aria-haspopup": "menu" as const,
    onContextMenu: (e: MouseEvent) => trigger(e, e.clientX, e.clientY),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
        trigger(e);
    },
  };
}
type Items = readonly (readonly [string, typeof Pencil])[];
// One keyboard and dismissal model for every contextual menu. Nested pages
// replace the list in place so a menu never leaves the window.
export function Menu({
  anchor,
  root,
  pages,
  off = [],
  action,
  close,
}: {
  anchor: Anchor;
  root: string;
  pages: Record<string, Items>;
  // These stay in their place and can't be chosen right now.
  off?: string[];
  action: (item: string) => void;
  close: () => void;
}) {
  const [page, go] = useState(root);
  const parent = useRef("");
  const typed = useRef({ text: "", at: 0 });
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = menu.current!;
    if (!node.matches(":popover-open")) node.showPopover();
    node.scrollTop = 0;
    node.style.left =
      Math.max(6, Math.min(anchor.x, innerWidth - node.offsetWidth - 6)) + "px";
    const room = innerHeight - node.offsetHeight - 6;
    node.style.top =
      Math.max(
        6,
        anchor.above && anchor.y > room
          ? anchor.above - node.offsetHeight
          : Math.min(anchor.y, room),
      ) + "px";
    const back =
      page === root
        ? [...node.querySelectorAll("button")].find(
            (b) => b.textContent === parent.current,
          )
        : null;
    (back ?? node.querySelector("button"))?.focus({ preventScroll: true });
    // WebKit can deliver contextmenu before mouseup. Native light-dismiss
    // treats that same release as an outside click on newly opened popovers.
    const dismiss = () => node.hidePopover();
    const outside = (e: Event) => {
      if (!e.composedPath().includes(node)) dismiss();
    };
    // A growing composer can scroll the chat. Dismiss on the reader's
    // gesture instead, leaving the menu's own scrolling alone.
    document.addEventListener("wheel", outside, true);
    document.addEventListener("touchmove", outside, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("wheel", outside, true);
      document.removeEventListener("touchmove", outside, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [anchor, page]);
  const items =
    page === root
      ? pages[page]
      : [["Back", ChevronLeft] as const, ...pages[page]];
  function navigate(label: string) {
    if (label === "Back") {
      go(root);
      return;
    }
    if (pages[label]) {
      parent.current = label;
      go(label);
      return;
    }
    menu.current?.hidePopover();
    anchor.source.focus({ preventScroll: true });
    close();
    action(label);
  }
  return (
    <div
      ref={menu}
      className="bot-menu"
      role="menu"
      aria-label={page}
      popover="manual"
      onToggle={(e) => {
        if (
          e.newState === "closed" &&
          !e.currentTarget.matches(":popover-open")
        )
          close();
      }}
      onKeyDown={(e) => {
        const buttons = [
          ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:enabled",
          ),
        ];
        if (e.key === "ArrowLeft" && page !== root) {
          e.preventDefault();
          go(root);
          return;
        }
        if (e.key === "ArrowRight") {
          const label = document.activeElement?.textContent ?? "";
          if (pages[label]) {
            e.preventDefault();
            navigate(label);
          }
          return;
        }
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          e.currentTarget.hidePopover();
          anchor.source.focus({ preventScroll: true });
          return;
        }
        // Typing the start of an item goes to it, as in any Mac menu.
        if (
          e.key.length === 1 &&
          !(e.metaKey || e.ctrlKey || e.altKey) &&
          (e.key !== " " || e.timeStamp - typed.current.at < 700)
        ) {
          const again = e.timeStamp - typed.current.at < 700;
          const text = (again ? typed.current.text : "") + e.key.toLowerCase();
          typed.current = { text, at: e.timeStamp };
          const found = buttons.find((b) =>
            b.textContent!.toLowerCase().startsWith(text),
          );
          found?.focus();
          e.preventDefault();
          return;
        }
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const next =
          buttons.indexOf(document.activeElement as HTMLButtonElement) +
          (e.key === "ArrowDown" ? 1 : -1);
        buttons[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? buttons.length - 1
              : (next + buttons.length) % buttons.length
        ].focus();
      }}
    >
      {items.map(([label, Icon]) => (
        <button
          key={label}
          role="menuitem"
          className={label === "Delete bot" ? "destructive" : ""}
          disabled={off.includes(label)}
          aria-haspopup={pages[label] ? "menu" : undefined}
          onClick={() => navigate(label)}
        >
          <Icon />
          {label}
          {pages[label] && <ChevronRight className="menu-next" />}
        </button>
      ))}
    </div>
  );
}

const extras = {
  Details: Info,
  "Share chat": Upload,
  "Watch screen": Monitor,
};
export function BotMenu({
  muted,
  pinned,
  unread,
  featured,
  off,
  ...props
}: {
  anchor: Anchor;
  muted: boolean;
  pinned: boolean;
  unread: boolean;
  featured: boolean;
  off?: string[];
  action: (item: string) => void;
  close: () => void;
}) {
  const pages: Record<string, Items> = {
    "Bot actions": [
      ...(props.anchor.extra ?? []).map(
        (label) => [label, extras[label]] as const,
      ),
      ["Edit bot", Pencil],
      ["Avatar and color", Palette],
      ["Chat appearance", ImagePlus],
      ["Organize", Folder],
      ["More", Ellipsis],
      featured ? ["Replace main bot…", Star] : ["Delete bot", Trash2],
    ],
    // The main bot has a fixed place, so there is nothing to pin or move.
    Organize: featured
      ? [
          ["Move to…", Folder],
          ["Duplicate", Copy],
        ]
      : [
          [pinned ? "Unpin bot" : "Pin bot", Pin],
          ["Make main bot", Star],
          ["Move to…", Folder],
          ["Move up", ArrowUp],
          ["Move down", ArrowDown],
          ["Duplicate", Copy],
        ],
    More: [
      ...((muted
        ? [["Unmute notifications", Bell]]
        : [
            ["Mute notifications", BellOff],
            ["Snooze for an hour", AlarmClock],
            ["Snooze until…", AlarmClock],
          ]) as Items),
      [unread ? "Mark as read" : "Mark as unread", Mail],
      ["Search this chat", Search],
      ["Pause", Pause],
      ["Archive", Archive],
    ],
  };
  return <Menu root="Bot actions" pages={pages} off={off} {...props} />;
}

// Preserve the browser's selection, link and editing menus. The trigger
// remains the keyboard return point even for a click high in a long reply.
export function messageContext(open: (a: Anchor) => void, selector: string) {
  return {
    onContextMenu(e: MouseEvent<HTMLElement>) {
      if (
        e.defaultPrevented ||
        !window.getSelection()?.isCollapsed ||
        (e.target as HTMLElement).closest(
          "a, button, input, textarea, [contenteditable]",
        )
      )
        return;
      const source = e.currentTarget.querySelector<HTMLElement>(selector);
      if (!source) return;
      e.preventDefault();
      open({ key: "message", source, x: e.clientX, y: e.clientY });
    },
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      const source = e.target as HTMLElement;
      if (
        !source.matches(selector) ||
        !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
      )
        return;
      e.preventDefault();
      const rect = source.getBoundingClientRect();
      open({
        key: "message",
        source,
        x: rect.left,
        y: rect.bottom,
        above: rect.top,
      });
    },
  };
}
