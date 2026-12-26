import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowDownToLine,
  Bell,
  ChartNoAxesCombined,
  ChevronRight,
  Ellipsis,
  Info,
  Keyboard,
  KeyRound,
  Laptop,
  LogOut,
  Settings,
  UserRound,
} from "lucide-react";
import { api } from "./bots.tsx";
import { signOut } from "./settings.tsx";
import { page as releases, useUpdates } from "./updates.tsx";
import { calendar, type Row } from "./usage-data.ts";
import { visit } from "./visit.ts";
import "./profile-menu.css";

const edge = 8;
const clamp = (value: number, most: number) =>
  Math.max(edge, Math.min(value, most - edge));
const itemsIn = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:enabled')].filter(
    (item) => item.closest('[role="menu"]') === menu,
  );

// Moves through one menu. True when the key was one of those.
function walked(e: KeyboardEvent<HTMLElement>) {
  const items = itemsIn(e.currentTarget);
  const at = items.indexOf(document.activeElement as HTMLElement);
  const to = {
    ArrowDown: at + 1,
    ArrowUp: at < 0 ? -1 : at - 1,
    Home: 0,
    End: -1,
  }[e.key];
  if (to !== undefined) items.at(to === items.length ? 0 : to)?.focus();
  // Typing the start of an item goes to it, as in any Mac menu.
  else if (e.key.length === 1 && e.key !== " ")
    [...items.slice(at + 1), ...items]
      .find((x) => x.textContent!.toLowerCase().startsWith(e.key.toLowerCase()))
      ?.focus();
  else return false;
  return true;
}

function Item({
  icon,
  label,
  note,
  hint,
  ...rest
}: {
  icon: ReactNode;
  label: string;
  note?: ReactNode;
  hint?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      title={hint}
      onPointerMove={(e) => {
        // One highlight at a time, wherever the last move came from.
        if (
          e.pointerType === "mouse" &&
          document.activeElement !== e.currentTarget
        )
          e.currentTarget.focus({ preventScroll: true });
      }}
      {...rest}
    >
      {icon}
      <span>{label}</span>
      {note && <small>{note}</small>}
    </button>
  );
}

// How often a model ran for any bot since Monday, from Posse's own records.
// Nothing is shown until that is known.
function useWeek(bot: string) {
  const [runs, set] = useState<number>();
  useEffect(() => {
    if (!bot) return;
    let current = true;
    const { edges } = calendar("Week", Date.now());
    api("preferences", bot, { op: "usageHistory", all: true, edges })
      .then(({ rows }: { rows: Row[] }) => {
        if (current) set(rows.reduce((sum, row) => sum + row.runs, 0));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [bot]);
  return runs;
}

const more = [
  ["Personalization", UserRound],
  ["Notifications", Bell],
  ["Devices", Laptop],
  ["Shortcuts", Keyboard],
  ["About", Info],
] as const;

function Contents({
  bot,
  choose,
  close,
}: {
  bot: string;
  choose: (section: string) => void;
  close: () => void;
}) {
  const { info, note, restarting, restart } = useUpdates();
  const runs = useWeek(bot);
  const [failed, fail] = useState(false);
  const parent = useRef<HTMLDivElement>(null),
    submenu = useRef<HTMLDivElement>(null),
    aim = useRef(0);
  const [open, setOpen] = useState(false);
  useEffect(() => () => clearTimeout(aim.current), []);
  function unfold(focus: boolean) {
    clearTimeout(aim.current);
    const menu = submenu.current!;
    const row = parent.current!.getBoundingClientRect(),
      box = parent.current!.closest("[popover]")!.getBoundingClientRect();
    if (!menu.matches(":popover-open")) menu.showPopover();
    const { offsetWidth: width, offsetHeight: height } = menu;
    // To the right, else to the left, else over the menu and below its row.
    const right = box.right + 3,
      left = box.left - width - 3;
    const fits = right + width + edge <= innerWidth;
    const over = !fits && left < edge;
    menu.style.left =
      (fits ? right : over ? clamp(right, innerWidth - width) : left) + "px";
    menu.style.top =
      clamp(over ? row.bottom + 3 : row.top - 6, innerHeight - height) + "px";
    if (focus) itemsIn(menu)[0]?.focus();
  }
  function fold() {
    clearTimeout(aim.current);
    if (submenu.current?.matches(":popover-open"))
      submenu.current.hidePopover();
  }
  // The way to the submenu may cross another row, so it waits a moment.
  function pointed(e: PointerEvent) {
    if (
      e.pointerType !== "mouse" ||
      submenu.current!.contains(e.target as Node)
    )
      return;
    const item = (e.target as Element).closest('[role="menuitem"]');
    if (!item) return;
    clearTimeout(aim.current);
    if (parent.current!.contains(item)) {
      if (!open) aim.current = window.setTimeout(() => unfold(false), 110);
    } else if (open) aim.current = window.setTimeout(fold, 260);
  }
  const ready = info?.available && info.state === "ready";
  return (
    <div onPointerOver={pointed}>
      {ready && (
        <div role="group" aria-label="Update">
          <Item
            icon={<ArrowDownToLine />}
            label={
              restarting
                ? "Restarting…"
                : info.manual
                  ? "Download update"
                  : "Restart to update"
            }
            hint={info.version && "Posse " + info.version}
            disabled={restarting}
            onClick={() => {
              if (!info.manual) return restart();
              close();
              void visit(releases);
            }}
          />
          {note && <p role="status">{note}</p>}
        </div>
      )}
      <div role="group" aria-label="Usage">
        <Item
          icon={<ChartNoAxesCombined />}
          label="Usage"
          note={
            runs !== undefined &&
            `${runs.toLocaleString()} ${runs === 1 ? "run" : "runs"} this week`
          }
          hint={
            runs === undefined
              ? undefined
              : "All bots since Monday, including failed runs"
          }
          onClick={() => choose("Usage")}
        />
      </div>
      <div role="group" aria-label="Posse">
        <Item
          icon={<Settings />}
          label="Settings"
          onClick={() => choose("General")}
        />
        <div
          ref={parent}
          role="none"
          onKeyDown={(e) => {
            if (submenu.current!.contains(e.target as Node)) return;
            if (e.key === "ArrowRight") unfold(true);
            else if (open && ["ArrowLeft", "Escape"].includes(e.key)) fold();
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-haspopup="menu"
            aria-expanded={open}
            onPointerMove={(e) => {
              if (
                e.pointerType === "mouse" &&
                document.activeElement !== e.currentTarget
              )
                e.currentTarget.focus({ preventScroll: true });
            }}
            onClick={(e) => unfold(!e.detail)}
          >
            <Ellipsis />
            <span>More</span>
            <ChevronRight />
          </button>
          <div
            ref={submenu}
            className="profile-menu"
            // It goes away with the menu around it, or by the rules above.
            popover="manual"
            role="menu"
            aria-label="More"
            tabIndex={-1}
            onPointerEnter={() => clearTimeout(aim.current)}
            onBeforeToggle={(e) => setOpen(e.newState === "open")}
            onKeyDown={(e) => {
              if (e.metaKey || e.ctrlKey || e.altKey) return;
              if (e.key === "Escape" || e.key === "ArrowLeft") {
                fold();
                parent.current!.querySelector("button")!.focus();
              } else if (!walked(e)) return;
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {more.map(([name, Icon]) => (
              <Item
                key={name}
                icon={<Icon />}
                label={name === "About" ? "About Posse" : name}
                onClick={() => choose(name)}
              />
            ))}
          </div>
        </div>
      </div>
      <div role="group" aria-label="Account">
        <Item
          icon={<KeyRound />}
          label="Accounts"
          onClick={() => choose("Accounts")}
        />
        {sessionStorage.webOwner && (
          <Item
            icon={<LogOut />}
            label="Sign out of this server"
            onClick={() => {
              fail(false);
              signOut().catch(() => fail(true));
            }}
          />
        )}
        {failed && (
          <p role="alert">Couldn’t reach the server. Reconnect to sign out.</p>
        )}
      </div>
    </div>
  );
}

// The person's own row at the foot of the bot list. All of it opens the menu,
// which sits right above it, or below where there is no room above.
export function ProfileMenu({
  name,
  bot,
  open,
}: {
  name: string;
  // Whose key the records are asked with. They cover every bot.
  bot: string;
  open: (section: string) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null),
    // Opened with a key, so the first item is chosen right away.
    keyed = useRef(false);
  const [shown, show] = useState(false);
  function close() {
    if (menu.current?.matches(":popover-open")) menu.current.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  function place() {
    const row = trigger.current!.getBoundingClientRect(),
      { style } = menu.current!;
    const above = row.top - 6 - edge,
      below = innerHeight - row.bottom - 6 - edge;
    const up = above >= Math.min(260, below);
    // The width is in the styles, and the height grows away from the row.
    style.left = clamp(row.left, innerWidth - 245) + "px";
    style.top = up ? "auto" : row.bottom + 6 + "px";
    style.bottom = up ? innerHeight - row.top + 6 + "px" : "auto";
    style.maxHeight = (up ? above : below) + "px";
  }
  useEffect(() => {
    if (!shown) return;
    const away = () => menu.current?.hidePopover();
    // One of the window's shortcuts goes on to whatever it opens.
    const shortcut = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.length === 1) close();
    };
    window.addEventListener("keydown", shortcut, true);
    window.addEventListener("resize", away);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("keydown", shortcut, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("blur", away);
    };
  }, [shown]);
  return (
    <>
      <button
        ref={trigger}
        className="account-link"
        aria-label={"Account menu, " + name}
        aria-haspopup="menu"
        aria-expanded={shown}
        title={name}
        popoverTarget="profile-menu"
        onClick={(e) => {
          keyed.current = !e.detail;
          // WebKit doesn't focus a button that is clicked.
          e.currentTarget.focus({ preventScroll: true });
        }}
        onKeyDown={(e) => {
          if (shown || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
          e.preventDefault();
          keyed.current = true;
          menu.current!.showPopover();
        }}
      >
        <span className="initials">
          {name
            .split(/\s+/)
            .slice(0, 2)
            .map((s) => s[0])
            .join("")
            .toUpperCase()}
        </span>
        <span>{name}</span>
      </button>
      <div
        ref={menu}
        id="profile-menu"
        className="profile-menu"
        popover="auto"
        role="menu"
        aria-label="Account menu"
        tabIndex={-1}
        onBeforeToggle={(e) => {
          // React sends the submenu's own through here too.
          if (e.target !== e.currentTarget) return;
          if (e.newState === "open") place();
          show(e.newState === "open");
        }}
        onToggle={(e) => {
          if (e.target !== e.currentTarget || e.newState !== "open") return;
          const node = e.currentTarget;
          if (!node.contains(document.activeElement))
            (keyed.current ? itemsIn(node)[0] : node)?.focus();
        }}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          if (e.key === "Escape" || e.key === "Tab") close();
          else if (!walked(e)) return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {shown && (
          <Contents
            bot={bot}
            close={close}
            choose={(section) => {
              // The page returns the focus to the row it came from.
              close();
              open(section);
            }}
          />
        )}
      </div>
    </>
  );
}
