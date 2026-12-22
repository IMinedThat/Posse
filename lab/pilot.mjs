import { spawn, execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { relay, change } from "../deploy/services.mjs";
import { mkdtempSync, rmSync } from "node:fs";
// Only the disposable m6demo VM. The owner credential never leaves the guest.
const ssh = [
  "-F",
  ".lab/lima/pilot-m6demo/ssh.config",
  "-o",
  "ControlMaster=no",
  "-o",
  "ControlPath=none",
  "-o",
  "ExitOnForwardFailure=yes",
];
const tunnel = spawn(
  "ssh",
  [...ssh, "-N", "-L", "127.0.0.1:4319:127.0.0.1:4319", "lima-pilot-m6demo"],
  { stdio: "inherit" },
);
const dir = mkdtempSync(".lab/services-");
const server = relay(dir, 4319, 4321);
try {
  await once(server, "listening");
  change(dir, "companion", 100);
  for (let i = 0; i < 30; i++) {
    if (
      await fetch("http://127.0.0.1:4321/").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await delay(400);
  }
  assert.equal(tunnel.exitCode, null);
  const code = execFileSync(
    "ssh",
    [
      ...ssh,
      "lima-pilot-m6demo",
      "sudo -n docker exec -i -u node personal-ai-linux-controller-1 node --input-type=module -",
    ],
    {
      encoding: "utf8",
      input: `
 import {readFileSync} from "node:fs";
 const token=readFileSync(".lab/server/owner","utf8");
 const response=await fetch("http://127.0.0.1:4319/routines",{method:"POST",headers:{authorization:"Bearer "+token},body:JSON.stringify({op:"invite"})});
 process.stdout.write((await response.json()).code)`,
    },
  );
  async function call(path, token, body = {}, status = 200) {
    const result = await fetch("http://127.0.0.1:4321/" + path, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
    assert.equal(result.status, status);
    return result.json();
  }
  const pair = await call("pair", code);
  const path = "companion?conversation=main";
  const { generation, identityRevision } = await call(path, pair.token);
  const id = randomUUID();
  await call(
    path,
    pair.token,
    {
      id,
      generation,
      identityRevision,
      text: "What is 4 plus 3? Reply with a number.",
    },
    202,
  );
  for (let i = 0; i < 90; i++) {
    const last = (await call(path, pair.token)).turns.at(-1);
    if (last?.status === "done" && last.reply) {
      console.log(
        "New dedicated VM paired and returned a real reply through the private relay",
      );
      break;
    }
    await delay(750);
    assert.ok(i < 89);
  }
  change(dir, "companion", 0);
  assert.equal((await fetch("http://127.0.0.1:4321/")).status, 403);
  assert.ok((await fetch("http://127.0.0.1:4319/")).ok);
} finally {
  tunnel.kill();
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true });
}
