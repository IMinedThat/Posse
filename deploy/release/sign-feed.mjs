// Offline publisher tool. Private key stays outside the checkout.
import { readFileSync, writeFileSync } from "node:fs";
import { createPrivateKey, sign } from "node:crypto";
import { fingerprint, validate, assess } from "./update.mjs";
const [pkg, number, keyFile, out] = process.argv.slice(2);
if (!out)
  throw Error(
    "Supply approved pkg, build number, private key file, new metadata file",
  );
assess(pkg);
const key = createPrivateKey(readFileSync(keyFile));
if (key.asymmetricKeyType !== "ed25519")
  throw Error("Use the designated Ed25519 signing identity");
const message = JSON.stringify(
  validate(
    {
      product: "Posse",
      platform: "darwin-arm64",
      build: Number(number),
      expires: Date.now() + 30 * 86400000,
      ...(await fingerprint(pkg)),
    },
    1,
  ),
);
const signature = sign(null, Buffer.from(message), key).toString("base64");
writeFileSync(out, JSON.stringify({ message, signature }), {
  flag: "wx",
  mode: 0o600,
});
