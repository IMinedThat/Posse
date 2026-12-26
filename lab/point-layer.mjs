// Loads the built layer in a hidden Mac web view, the way src-tauri/src/point.rs
// does. The server takes any free port for a few seconds. Run npm run build first.
import { spawnSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "posse-point-"));
const server = createServer((req, res) => {
  const name = /^\/assets\/point-layer\.(js|css)$/.exec(req.url ?? "");
  if (!name) return void res.writeHead(404).end("{}");
  // The same headers as the controller's.
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  );
  res.setHeader(
    "content-type",
    name[1] === "js" ? "text/javascript" : "text/css",
  );
  res.end(readFileSync("dist" + req.url));
});
let code = 1;
try {
  const built = spawnSync(
    "swiftc",
    ["lab/point-layer.swift", "-o", join(dir, "webview")],
    { stdio: "inherit" },
  );
  if (built.status) throw Error("Couldn’t build the web view");
  writeFileSync(
    join(dir, "before.js"),
    `window.possePoint={bot:"a",name:"Sol",local:false,listens:false,billed:false,answers:false,words:"",light:false};
    window.__TAURI_INTERNALS__={invoke:async(command)=>{
      if(command==="point_under")return {app:1,owner:"Made up",name:"Row",kind:"row",secure:false,window:false,exact:true,area:{x:.25,y:.25,w:.5,h:.125}};
      if(command==="point_exact")return true;
      if(command==="point_private")return [];
      if(command!=="point_still")return;
      const c=document.createElement("canvas");c.width=2400;c.height=1600;
      const pen=c.getContext("2d");pen.fillStyle="#cde";pen.fillRect(0,0,2400,1600);
      return c.toDataURL("image/jpeg");
    }};` + readFileSync("src-tauri/src/point.js", "utf8"),
  );
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const child = spawn(
    join(dir, "webview"),
    [
      `http://127.0.0.1:${server.address().port}/assets/point-layer.js#synthetic-key`,
      join(dir, "before.js"),
    ],
    { stdio: "inherit" },
  );
  code = await new Promise((done) => child.on("exit", done));
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = code ?? 1;
