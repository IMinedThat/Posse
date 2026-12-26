import { useMemo, type ReactNode } from "react";
import { Plot } from "./plot.tsx";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { visit } from "./visit.ts";
import { inTree } from "./names.ts";
import { Mention, useFinder } from "./mentions.tsx";

const opens = (href: string) =>
  /^https?:\/\//i.test(href) && URL.canParse(href);
// "mybank.com" that really goes somewhere else shows where.
function misleading(words: ReactNode, href: string) {
  const site = /(?:[a-z0-9-]+\.)+[a-z]{2,}/i.exec([words].flat().join(""))?.[0];
  const plain = (host: string) => host.toLowerCase().replace(/^www\./, "");
  return !!site && plain(site) !== plain(new URL(href).hostname);
}
export default function Formatted({ text }: { text: string }) {
  const find = useFinder(text);
  const plugins = useMemo(
    () => [
      remarkGfm,
      () => (tree: Parameters<typeof inTree>[0]) => inTree(tree, find),
    ],
    [find],
  );
  return (
    <div className="reply rich-text">
      <Markdown
        remarkPlugins={plugins}
        components={{
          // Only names of bots become one of these. See names.ts.
          ...{
            "bot-name": ({
              bot,
              children,
            }: {
              bot: string;
              children: ReactNode;
            }) => <Mention bot={bot}>{children}</Mention>,
          },
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) =>
            href && opens(href) ? (
              <a
                className="url"
                href={href}
                title={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  // Posse's own window can't show other sites.
                  if (location.hostname !== "127.0.0.1") return;
                  e.preventDefault();
                  void visit(href);
                }}
              >
                {children}
                {misleading(children, href) &&
                  " (" + new URL(href).hostname + ")"}
              </a>
            ) : (
              <span className="url">{children}</span>
            ),
          code: ({ children, className }) =>
            className === "language-chart" && typeof children === "string" ? (
              <Plot source={children} />
            ) : (
              <code>{children}</code>
            ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
