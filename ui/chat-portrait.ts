// A small cut-paper creature, drawn and flattened on this device just like
// an uploaded photo. No external images, font dependencies or network calls.
export function portrait() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const c = canvas.getContext("2d")!;
  const pick = <T>(items: T[]) =>
    items[Math.floor(Math.random() * items.length)];
  const hue = Math.floor(Math.random() * 360);
  const ink = `hsl(${hue} 52% 16%)`;
  const light = `hsl(${hue + 145} 94% 84%)`;
  const shade = `hsl(${hue + 160} 72% 61%)`;
  const sky = c.createLinearGradient(0, 0, 180, 256);
  sky.addColorStop(0, `hsl(${hue} 92% 78%)`);
  sky.addColorStop(1, `hsl(${hue + 48} 65% 42%)`);
  c.fillStyle = sky;
  c.fillRect(0, 0, 256, 256);
  function oval(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    angle = 0,
  ) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, w, h, angle, 0, 2 * Math.PI);
    c.fill();
  }
  c.translate(128, 140);
  c.rotate((Math.random() - 0.5) * 0.44);
  const ears = pick([18, 27, 34]);
  const height = pick([32, 46, 56]);
  oval(0, 105, 73, 71, shade);
  for (const side of [-1, 1]) {
    oval(side * 53, -51, ears, height, light, side * 0.48);
    oval(side * 53, -51, ears * 0.58, height * 0.76, shade, side * 0.48);
  }
  oval(0, 4, 91, 78, shade);
  oval(0, -3, 91, 78, light);
  const gaze = pick([-6, 0, 6]);
  const spacing = pick([30, 38, 43]);
  for (const side of [-1, 1]) {
    const x = spacing * side;
    oval(x, -7, 22, 29, "#fffdf7");
    oval(x + gaze, -6, 13, 20, ink);
    oval(x + gaze - 4, -14, 4, 5, "white");
    oval(side * 56, 26, 13, 7, shade);
  }
  c.beginPath();
  c.moveTo(-12, 23);
  c.quadraticCurveTo(0, pick([36, 43]), 12, 23);
  c.lineWidth = 6;
  c.lineCap = "round";
  c.strokeStyle = ink;
  c.stroke();
  return canvas.toDataURL();
}
