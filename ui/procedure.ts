import {
  manifest,
  requirements,
  dependencies,
  safeTask,
} from "../controller/procedure-check.ts";
const field = /\{\{([A-Za-z][A-Za-z0-9_]{0,39})\}\}/g;
export function inputs(steps: string) {
  return [...new Set([...steps.matchAll(field)].map((match) => match[1]))];
}
// What has no value yet stays a field.
export const fill = (steps: string, values: Map<string, string>) =>
  steps.replace(field, (whole, key) => values.get(key)?.trim() || whole);
export function procedure(
  task: { name: string; steps: string; version: number },
  values: Map<string, string>,
) {
  if (inputs(task.steps).some((key) => !values.get(key)?.trim())) return;
  const steps = fill(task.steps, values);
  return [
    "Follow this procedure after checking permissions. Ask before any external changes.",
    task.name + (task.version ? " · v" + task.version : " · draft"),
    steps,
  ].join("\n");
}
// Compare contiguous revisions without building a quadratic table for large imports.
export function changes(before: string, after: string) {
  let first = 0;
  while (first < before.length && before[first] === after[first]) first++;
  let tail = 0;
  while (
    tail < Math.min(before.length, after.length) - first &&
    before.at(-1 - tail) === after.at(-1 - tail)
  )
    tail++;
  return {
    prefix: before.slice(0, first),
    removed: before.slice(first, before.length - tail),
    added: after.slice(first, after.length - tail),
    suffix: before.slice(before.length - tail),
  };
}

export function bundleSkill(skill: {
  name: string;
  steps: string;
  version: number;
}) {
  if (
    !safeTask(skill.name + "\n" + skill.steps) ||
    requirements(skill.steps).some((k) => !dependencies.includes(k))
  )
    throw Error();
  return {
    version: 2,
    manifest: manifest(skill),
    files: [
      { path: "SKILL.md", content: "# " + skill.name + "\n\n" + skill.steps },
    ],
  };
}
export function readSkill(raw: string, filename: string) {
  let meta: ReturnType<typeof manifest> | undefined;
  let source = raw.replace(/\r\n?/g, "\n"),
    name = "";
  if (filename.toLowerCase().endsWith(".json")) {
    const bundle = JSON.parse(source);
    if (
      ![1, 2].includes(bundle?.version) ||
      (bundle.version === 2 && !bundle.manifest) ||
      !Array.isArray(bundle.files) ||
      bundle.files.length !== 1 ||
      bundle.files[0]?.path !== "SKILL.md" ||
      typeof bundle.files[0]?.content !== "string" ||
      Object.keys(bundle.files[0]).some(
        (k) => !["path", "content"].includes(k),
      ) ||
      Object.keys(bundle).some(
        (k) =>
          ![
            "version",
            "files",
            ...(bundle.version === 2 ? ["manifest"] : []),
          ].includes(k),
      )
    )
      throw Error();
    meta = bundle.manifest;
    source = bundle.files[0].content.replace(/\r\n?/g, "\n");
  }
  if (source.startsWith("---\n")) {
    const end = source.indexOf("\n---\n", 4);
    if (end < 0) throw Error();
    for (const field of source.slice(4, end).split("\n")) {
      const m = /^(name|description): +(.+)$/.exec(field);
      if (!m) throw Error();
      if (m[1] === "name") name = m[2];
    }
    source = source.slice(end + 5).trim();
  }
  const title = source.match(/^# ([^\n]{1,80})\n/);
  const steps = source.slice(title?.[0].length ?? 0).trim();
  name = name || title?.[1] || "";
  if (
    !steps ||
    !safeTask(name + "\n" + steps) ||
    requirements(steps).some((k) => !dependencies.includes(k)) ||
    steps.length > 3000 ||
    name.length > 80 ||
    /[\0]/.test(steps + name) ||
    /^(?:```|~~~)(?:bash|sh|powershell|python|js|javascript)\b|\]\((?:file:|\.\.\/|\/)|^#!|^\s*(?:curl|sudo|npm install|pip install)\s/im.test(
      steps,
    )
  )
    throw Error();
  if (meta) {
    const expected = manifest({ steps, version: meta.revision });
    if (
      !Number.isSafeInteger(meta.revision) ||
      meta.revision < 1 ||
      Object.keys(meta).length !== 4 ||
      Object.entries(expected).some(
        ([k, v]) =>
          JSON.stringify(meta![k as keyof typeof expected]) !==
          JSON.stringify(v),
      )
    )
      throw Error();
    return { name, steps, origin: meta.revision };
  }
  return { name, steps };
}
export function findSkills<
  T extends { id: string; name: string; steps: string },
>(skills: T[], query: string) {
  const latest = skills.filter(
    (s, i) => skills.findIndex((a) => a.id === s.id) === i,
  );
  const key = query.replace(/[.!]$/, "").toLowerCase().trim();
  const exact = latest.filter((s) => s.name.toLowerCase() === key);
  if (exact.length) return exact;
  const words = key.match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  if (words.length < 2) return [];
  return latest.filter((s) =>
    words.every((w) => (s.name + " " + s.steps).toLowerCase().includes(w)),
  );
}
