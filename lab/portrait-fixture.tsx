import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Face, portraitIds } from "../ui/avatar.tsx";
import { Palette } from "../ui/palette.tsx";

function Portraits() {
  const [color, change] = useState<string | null>(null);
  return (
    <>
      <Palette color={color} change={change} />
      {portraitIds.map((id) => (
        <span key={id} id={"shape-" + id}>
          <Face id={id} color={color} />
        </span>
      ))}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Portraits />);
