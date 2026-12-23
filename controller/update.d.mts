export type Update = {
  product: string;
  platform: string;
  build: number;
  version: string;
  file: string;
  size: number;
  sha256: string;
};
export const maxBytes: number;
export function validate(data: unknown): Update;
export function authenticate(envelope: unknown, pem: string): Update;
export function fingerprint(
  file: string,
): Promise<{ size: number; sha256: string }>;
export function releaseDirectory(feed: string): URL;
export function installed(
  node?: string,
): { app: string; feed: string; key: string } | undefined;
export function buildOf(app: string): Promise<number>;
export function movable(app: string): boolean;
export function latest(
  feed: string,
  key: string,
  signal: AbortSignal,
): Promise<Update>;
export function download(
  meta: Update,
  folder: string,
  signal: AbortSignal,
  progress?: (share: number) => void,
): Promise<string>;
export function prepare(dir: string, meta: Update, app: string): Promise<void>;
export function waiting(app: string): Promise<number | undefined>;
export function discard(app: string): Promise<void>;
export function tidy(app: string): Promise<unknown>;
export function install(app: string, before?: () => void): Promise<boolean>;
