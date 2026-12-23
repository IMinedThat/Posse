// Makes the key that signs updates, once. The private half goes straight into
// this Mac's keychain and is never printed. The public half goes in the app.
// Without the private half, people have to download the next version by hand.
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { keep, look } from "../../controller/keychain.ts";

const drawer = "Posse updates",
  name = "publisher";
if (await look(drawer, name))
  throw Error("There is already a publisher key in this keychain");
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
writeFileSync(
  new URL("publisher.pub", import.meta.url),
  publicKey.export({ type: "spki", format: "pem" }),
  { flag: "wx" },
);
await keep(
  drawer,
  name,
  privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url"),
);
console.log("Saved in the keychain as “" + drawer + "”");
