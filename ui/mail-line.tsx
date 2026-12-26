import {
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";

// A line of an email, such as its subject. It takes more room once there are
// more words in it than fit, also when the window gets narrower.
export function MailLine(props: ComponentProps<"textarea">) {
  const box = useRef<HTMLTextAreaElement>(null);
  const grow = () => {
    const at = box.current;
    if (!at) return;
    at.style.height = "0";
    at.style.height = at.scrollHeight + "px";
  };
  useLayoutEffect(grow, [props.value]);
  useLayoutEffect(() => {
    let width = box.current!.clientWidth;
    const look = new ResizeObserver(([{ target }]) => {
      if (target.clientWidth === width) return;
      width = target.clientWidth;
      grow();
    });
    look.observe(box.current!);
    return () => look.disconnect();
  }, []);
  return <textarea {...props} ref={box} rows={1} className="mail-box" />;
}
// Its name in front of it, and what is wrong with it below.
export const MailRow = ({
  name,
  children,
  end,
}: {
  name: string;
  children: ReactNode;
  end?: ReactNode;
}) => (
  <div>
    <dt aria-hidden>{name}</dt>
    <dd>{children}</dd>
    {end}
  </div>
);
