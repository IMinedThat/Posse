function field(value: unknown, limit: number, required = false) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    (required && !value.trim()) ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]|-----BEGIN .*PRIVATE KEY-----|\b(?:sk-|ghp_|github_pat_|xox[bp]-)[\w-]{12,}|\bBearer\s+\S{8,}|(?:password|cookie|api[_ -]?key|access[_ -]?token)\s*[:=]\s*\S+/i.test(
      value,
    )
  )
    throw Error(
      "Check template fields for private information or excessive length.",
    );
  return value.trim();
}
export function extras(data: Record<string, unknown>) {
  const skills = data.skills ?? [],
    capabilities = data.capabilities ?? [];
  if (
    !Array.isArray(skills) ||
    !Array.isArray(capabilities) ||
    skills.length > 12 ||
    capabilities.length > 32
  )
    throw Error("Invalid manifest");
  return {
    memory: field(data.memory ?? "", 2000),
    skills: skills.map((s) => ({
      name: field(s.name, 80, true),
      steps: field(s.steps ?? s.instructions, 3000, true),
    })),
    capabilities: capabilities.map((c) => field(c, 120, true)),
  };
}
// 3 to 5 are group pictures.
export const avatars = [
  0, 1, 2, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
  24, 25, 26,
];
export function parsePreset(source: string, filename: string) {
  const data = /\.(?:md|txt)$/i.test(filename)
    ? { name: filename.replace(/\.[^.]+$/, ""), instructions: source }
    : JSON.parse(source);
  const avatar = data.avatar ?? 0,
    color = data.color ?? null;
  if (
    !avatars.includes(avatar) ||
    (color !== null &&
      (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)))
  )
    throw Error("Invalid portrait");
  return {
    name: field(data.name, 40, true),
    avatar,
    color,
    instructions: field(
      data.instructions ?? data.system_prompt ?? data.systemPrompt ?? "",
      1200,
    ),
    role_label: field(data.role_label ?? data.role ?? "", 120),
    ...extras(data),
  };
}
export function profileChange(text: string) {
  const match =
    /^(?:please )?(?:rename (?:yourself|this bot) to|(?:set|change) your (name|role|instructions) to)\s+([\s\S]+)$/i.exec(
      text.trim(),
    );
  if (!match || match[2].endsWith("?")) return;
  const key =
    match[1]?.toLowerCase() === "instructions"
      ? "instructions"
      : match[1]?.toLowerCase() === "role"
        ? "role_label"
        : "name";
  if (match[2].length > { instructions: 1200, role_label: 120, name: 40 }[key])
    return;
  return { [key]: match[2] };
}
