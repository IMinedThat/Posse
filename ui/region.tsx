import { useRef, useState, type PointerEvent } from "react";
type Point = { x: number; y: number };
function point(e: PointerEvent<HTMLImageElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  const bound = (x: number) => Math.max(0, Math.min(1, x));
  return {
    x: bound((e.clientX - r.left) / r.width),
    y: bound((e.clientY - r.top) / r.height),
  };
}
export function Region({
  frame,
  cancel,
  attach,
}: {
  frame: string;
  cancel: () => void;
  attach: (file: File) => void;
}) {
  const image = useRef<HTMLImageElement>(null),
    [start, begin] = useState<Point>(),
    [end, move] = useState<Point>(),
    [ready, finish] = useState(false);
  const rect =
    start && end
      ? {
          x: Math.min(start.x, end.x),
          y: Math.min(start.y, end.y),
          w: Math.abs(start.x - end.x),
          h: Math.abs(start.y - end.y),
        }
      : null;
  function add() {
    const source = image.current;
    if (!rect || !source) return;
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(rect.w * source.naturalWidth);
    canvas.height = Math.floor(rect.h * source.naturalHeight);
    canvas
      .getContext("2d")!
      .drawImage(
        source,
        -Math.ceil(rect.x * source.naturalWidth),
        -Math.ceil(rect.y * source.naturalHeight),
      );
    canvas.toBlob((data) => {
      if (data && source.isConnected)
        attach(new File([data], "selection.png", { type: "image/png" }));
    });
  }
  return (
    <>
      <small>
        Frozen preview. Drag over text to include. Only the selection is
        attached for local text extraction. Review it before sending.
      </small>
      <div
        style={{
          position: "relative",
          width: "min(100%,89vh)",
          overflow: "hidden",
          margin: "auto",
        }}
      >
        <img
          ref={image}
          alt="Choose a screen region"
          style={{ width: "100%", cursor: "crosshair", touchAction: "none" }}
          draggable={false}
          src={frame}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            begin(point(e));
            move(point(e));
            finish(false);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) move(point(e));
          }}
          onPointerUp={(e) => {
            move(point(e));
            finish(true);
          }}
          onPointerCancel={() => begin(undefined)}
        />
        {rect && (
          <div
            style={{
              pointerEvents: "none",
              position: "absolute",
              left: rect.x * 100 + "%",
              top: rect.y * 100 + "%",
              width: rect.w * 100 + "%",
              height: rect.h * 100 + "%",
              outline: "2px solid white",
              boxShadow: "0 0 0 2000px #0009",
            }}
          />
        )}
      </div>
      <div className="desk-tools">
        <button onClick={cancel}>Discard selection</button>
        <button
          disabled={!ready || !rect || rect.w < 0.02 || rect.h < 0.02}
          onClick={add}
        >
          Attach selection
        </button>
      </div>
    </>
  );
}
