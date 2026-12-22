import { Plot } from "./plot.tsx";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export default function Formatted({ text }: { text: string }) {
  return (
    <div className="reply rich-text">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) => (
            <span className="url" title={href}>
              {children}
              {href && typeof children === "string" && children !== href
                ? " (" + href + ")"
                : ""}
            </span>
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
