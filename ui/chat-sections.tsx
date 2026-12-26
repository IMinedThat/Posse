import { useState } from "react";
import { Activity, Library, List, ArrowUp, ArrowRight } from "lucide-react";
import { Menu, type Anchor } from "./bot-menu.tsx";

// Read headings on demand. A section may have arrived after opening the pane,
// or be absent because this bot has no work of that kind.
export function ChatSections({
  library,
  select,
}: {
  library: boolean;
  select: (library: boolean) => void;
}) {
  const [index, show] = useState<{
    anchor: Anchor;
    sections: Map<string, HTMLElement>;
  }>();
  return (
    <div
      className="switcher chat-sections"
      role="group"
      aria-label="Bot details"
    >
      {["Activity", "Library"].map((label, i) => {
        const Icon = i ? Library : Activity;
        return (
          <button
            key={label}
            aria-pressed={library === Boolean(i)}
            onClick={() => select(Boolean(i))}
            onKeyDown={(e) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
                return;
              e.preventDefault();
              const next = e.key === "Home" ? 0 : e.key === "End" ? 1 : 1 - i;
              e.currentTarget.parentElement
                ?.querySelectorAll("button")
                [next].focus({ preventScroll: true });
              select(Boolean(next));
            }}
          >
            <Icon size={15} />
            {label}
          </button>
        );
      })}
      <button
        aria-label="Jump to section"
        title="Jump to section"
        aria-haspopup="menu"
        aria-expanded={!!index}
        onClick={(e) => {
          const source = e.currentTarget;
          const pane = source.closest(".profile")!;
          const sections = new Map<string, HTMLElement>();
          for (const heading of pane.querySelectorAll<HTMLElement>("h5")) {
            const label = heading.firstChild?.textContent?.trim();
            if (label && heading.offsetHeight) sections.set(label, heading);
          }
          const rect = source.getBoundingClientRect();
          show({
            anchor: {
              key: "sections",
              source,
              x: rect.right - 190,
              y: rect.bottom + 4,
              above: rect.top,
            },
            sections,
          });
        }}
      >
        <List size={16} />
      </button>
      {index && (
        <Menu
          root="Jump to section"
          anchor={index.anchor}
          close={() => show(undefined)}
          pages={{
            "Jump to section": [
              ["Back to top", ArrowUp],
              ...[...index.sections.keys()].map(
                (label) => [label, ArrowRight] as const,
              ),
            ],
          }}
          action={(label) => {
            const pane = index.anchor.source.closest<HTMLElement>(".profile")!;
            const target = index.sections.get(label);
            if (!target) {
              pane.scrollTop = 0;
              return;
            }
            target.tabIndex = -1;
            target.focus({ preventScroll: true });
            pane.scrollTop +=
              target.getBoundingClientRect().top -
              index.anchor.source.getBoundingClientRect().bottom -
              14;
          }}
        />
      )}
    </div>
  );
}
