import { official } from "./official.ts";
// Display names only. A task may declare a dependency, never a URL, a
// credential, an account binding or a command to install it.
export const dependencies = [
  "Workspace clock",
  "Microsoft Learn",
  "OpenAI Docs",
  "Grafana",
  ...official.map((entry) => entry.name),
];
export function requirements(steps: string) {
  return [
    ...new Set(
      [...steps.matchAll(/^Requires:[ \t]*(.*)$/gim)].flatMap((m) =>
        m[1].split(",").map((x) => x.trim()),
      ),
    ),
  ];
}
export function checkRequirements(steps: string, available: string[]) {
  return requirements(steps).map((name) => ({
    name,
    ready:
      dependencies.includes(name) &&
      available.filter((a) => a === name).length === 1,
  }));
}
export function manifest(skill: { steps: string; version: number }) {
  return {
    revision: skill.version,
    requires: requirements(skill.steps),
    examples: [...skill.steps.matchAll(/^Example:[ \t]*(.*)$/gim)].map(
      (m) => m[1],
    ),
    source: "Posse",
  };
}
export function safeTask(text: string) {
  return !/(?:-----BEGIN [^\n]*PRIVATE KEY-----|\bBearer\s+\S{8,}|\b(?:api[_ -]?key|password|access[_ -]?token|client[_ -]?secret)\s*[:=]\s*[^\s{]+|\bsk-[a-zA-Z0-9_-]{16,}|https?:\/\/[^/\s]+:[^/\s]+@)/i.test(
    text,
  );
}
