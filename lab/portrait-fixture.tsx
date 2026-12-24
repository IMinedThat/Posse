import { createRoot } from "react-dom/client";
import { useState } from "react";
import {
  AvatarStyle,
  Face,
  PortraitPicker,
  portraitIds,
  type FaceProps,
} from "../ui/avatar.tsx";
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
const root = createRoot(document.getElementById("root")!);
function show(props: Omit<FaceProps, "id">) {
  root.render(
    <>
      {[0, 16, 17, 18, 19, 20, 21, 22, 23, 24].map((id) => (
        <button key={id} id={"shape-" + id}>
          <Face id={id} {...props} />
        </button>
      ))}
    </>,
  );
}
function Picker({ initial, round }: { initial: number; round: boolean }) {
  const [selected, update] = useState(initial);
  return (
    <AvatarStyle.Provider value={round}>
      <main data-live="">
        <div className="shade create-bot">
          <div role="dialog">
            <div className="new-bot">
              <output>{selected}</output>
              <div className="hero-portrait">
                <Face id={selected} />
              </div>
              <div className="looks">
                <PortraitPicker selected={selected} update={update} />
              </div>
            </div>
          </div>
        </div>
      </main>
    </AvatarStyle.Provider>
  );
}
Object.assign(window, {
  show,
  picker: (initial = 0, round = true) =>
    root.render(
      <Picker key={initial + "-" + round} initial={initial} round={round} />,
    ),
});
root.render(<Portraits />);
