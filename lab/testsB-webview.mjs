import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

// The caller supplies setup.js and owns the directory and child process.
export function openWebView(dir) {
  // From a file, scripts only run in place.
  const html = readFileSync(dir + "/index.html", "utf8");
  const script = html.match(/<script[^>]+src="([^"]+)"[^>]*><\/script>/);
  const code = readFileSync(dir + script[1], "utf8");
  writeFileSync(
    dir + "/index.html",
    html
      .replace(
        "<head>",
        () =>
          '<head><meta name="local-controller" content="3"><script src="setup.js"></script>',
      )
      .replace(script[0], "")
      .replace(/(href|src)="\//g, '$1="./')
      .replaceAll(" crossorigin", "")
      .replace(
        "</body>",
        () =>
          '<script type="module">' +
          code.replaceAll("</script", "<\\/script") +
          "</script></body>",
      ),
  );
  execFileSync("swiftc", ["lab/mail-editor.swift", "-o", dir + "/webview"], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  return spawn(dir + "/webview", [dir + "/index.html"], {
    stdio: ["pipe", "pipe", "ignore"],
  });
}

export function commands(child) {
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  return async (command) => {
    child.stdin.write(JSON.stringify(command) + "\n");
    const { value, error } = JSON.parse((await lines.next()).value);
    if (error) throw Error(error);
    return value;
  };
}
