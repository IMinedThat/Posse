import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

// A throwaway certificate for just the loopback address.
export function localhostCertificate(dir) {
  const conf = join(dir, "tls.cnf");
  writeFileSync(
    conf,
    "[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=IP:127.0.0.1\n",
  );
  const cert = join(dir, "tls.crt");
  execFileSync(
    "openssl",
    [
      ..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost".split(
        " ",
      ),
      "-config",
      conf,
      "-keyout",
      join(dir, "tls.key"),
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );
  return cert;
}
