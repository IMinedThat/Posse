import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { replaceFile } from "./safe-file.ts";
import { keep, look, usable } from "./keychain.ts";

// A file encrypted with a key from the Mac keychain. Without a keychain
// nothing is written, and what it would hold lasts until Posse closes.
const drawer = "Posse accounts";
export function sealed<T>(file: string, name: string) {
  let lock: Buffer | undefined;
  return {
    async load(): Promise<T | undefined> {
      if (!usable() || !existsSync(file)) return;
      const key = await look(drawer, name);
      if (!key) return;
      lock = Buffer.from(key, "hex");
      const box = readFileSync(file);
      const open = createDecipheriv("aes-256-gcm", lock, box.subarray(0, 12));
      open.setAuthTag(box.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([open.update(box.subarray(28)), open.final()]).toString(),
      );
    },
    async save(value: T) {
      if (!usable()) return;
      if (!lock) {
        // Look first, so a key that is already there is never replaced. A new
        // one is read back by keep() before anything is encrypted with it.
        let key = await look(drawer, name);
        if (!key) {
          key = randomBytes(32).toString("hex");
          await keep(drawer, name, key);
        }
        lock = Buffer.from(key, "hex");
      }
      const iv = randomBytes(12);
      const seal = createCipheriv("aes-256-gcm", lock, iv);
      const body = Buffer.concat([
        seal.update(JSON.stringify(value)),
        seal.final(),
      ]);
      await replaceFile(file, Buffer.concat([iv, seal.getAuthTag(), body]));
    },
  };
}
