/** Platform interface. Session handles are opaque to callers. */
export type Signal = {
  kind: "text" | "tool" | "approval" | "error" | "cancelled" | "done";
  value: string;
};
export interface Agent {
  open(saved?: string): Promise<string>;
  /** Some engines allocate the durable handle during the first turn. */
  session?(): string;
  send(prompt: string): Promise<void>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}
export type Selection = {
  engine: string;
  provider: string;
  model: string;
  auth: string;
};
export function supported(
  selection: Selection,
  available: readonly Selection[],
) {
  return available.some(
    (candidate) =>
      candidate.engine === selection.engine &&
      candidate.provider === selection.provider &&
      candidate.model === selection.model &&
      candidate.auth === selection.auth,
  );
}
