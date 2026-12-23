declare module "*.css";
interface ImportMeta {
  glob<T>(pattern: string, options: { eager: true }): Record<string, T>;
}
declare const __ANY_BOT_VERSION__: string;
