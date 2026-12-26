import type { Area } from "./point.ts";

export const place = (area: Area) => ({
  left: area.x * 100 + "%",
  top: area.y * 100 + "%",
  width: area.w * 100 + "%",
  height: area.h * 100 + "%",
});
