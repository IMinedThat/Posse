import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Face } from "../ui/avatar.tsx";
import { Palette } from "../ui/palette.tsx";

function Portraits() {
  const [color, change] = useState<string | null>(null);
  return (
    <>
      <Palette color={color} change={change} />
      {[0, 1, 2, 6, 7, 8, 9, 10, 11, 12].map((id) => (
        <span key={id} id={"shape-" + id}>
          <Face id={id} color={color} />
        </span>
      ))}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Portraits />);
