// Keep the runner's ordering and run each requested case just once.
export function selected(parts, only = process.env.ONLY) {
  const names = only?.split(",") ?? Object.keys(parts);
  for (const name of names)
    if (!Object.hasOwn(parts, name)) throw Error("Unknown case: " + name);
  return Object.entries(parts).filter(([name]) => names.includes(name));
}
