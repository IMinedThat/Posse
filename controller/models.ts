import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { supported } from "../lab/contracts.ts";

const linux = process.env.PERSONAL_AI_DATABASE === "container";
const models = [
  {
    id: "qwen-0.5b",
    label: "Qwen 2.5 · 0.5B",
    repo: "mlx-community/Qwen2.5-0.5B-Instruct-4bit",
    revision: "a5339a4131f135d0fdc6a5c8b5bbed2753bbe0f3",
  },
  {
    id: "qwen-1.5b",
    label: "Qwen 2.5 · 1.5B",
    repo: "mlx-community/Qwen2.5-1.5B-Instruct-4bit",
    revision: "8b403126fc14f14cfc99bb4cfa72ecbc129ea677",
  },
];
// Match the Python downloader when developers move their cache off the system disk.
export function hubCache(env: NodeJS.ProcessEnv = process.env) {
  const base =
    env.HF_HOME ||
    join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "huggingface");
  const path =
    env.HF_HUB_CACHE || env.HUGGINGFACE_HUB_CACHE || join(base, "hub");
  return path
    .replace(/^~(?=\/|$)/, () => homedir())
    .replace(
      /\$\{(\w+)\}|\$(\w+)/g,
      (literal, braced, plain) => env[braced || plain] ?? literal,
    );
}
function snapshot(model: (typeof models)[number]) {
  if (process.env.PERSONAL_AI_DATA)
    return join(process.cwd(), "models", model.id);
  if (linux)
    return model.id === "qwen-1.5b"
      ? "/models/qwen-1.5b.gguf"
      : "/models/qwen.gguf";
  return join(
    hubCache(),
    "models--" + model.repo.replace("/", "--"),
    "snapshots",
    model.revision,
  );
}
// A test workspace has a stand-in for them (stand-in.ts), or none at all.
export const testing = () => process.env.TEST_WORKSPACE === "1";
export function catalog() {
  return models.map((m) => ({
    id: m.id,
    label: m.label,
    installed: testing()
      ? process.env.TEST_NO_LOCAL !== "1"
      : linux
        ? existsSync(snapshot(m))
        : [
            "model.safetensors",
            "config.json",
            "tokenizer.json",
            "tokenizer_config.json",
          ].every((f) => existsSync(join(snapshot(m), f))),
  }));
}
// Most people use a plan and have no model on this computer. Nothing may then
// offer one or count on it.
export const hasLocal = () => catalog().some((m) => m.installed);
export function available(
  engine: string,
  model: string,
  provider: string,
  auth: string,
) {
  const choices = catalog()
    .filter((m) => m.installed)
    .flatMap((m) =>
      ["codex", "hermes", "claude", "gemini", "opencode"].map((engine) => ({
        engine,
        model: m.id,
        provider: linux ? "llama.cpp" : "mlx",
        auth: "none",
      })),
    );
  return supported({ engine, model, provider, auth }, choices);
}
export function modelPath(id: string) {
  const model = models.find((m) => m.id === id);
  if (!model || !catalog().find((m) => m.id === id)?.installed)
    throw Error("Model unavailable");
  return snapshot(model);
}
