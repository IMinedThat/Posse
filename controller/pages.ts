import { execFile } from "node:child_process";

// The window can't show other sites, so the person's own browser does.
export function openPage(address: unknown) {
  let url: URL | undefined;
  try {
    url = new URL(String(address));
  } catch {}
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.length > 4000 ||
    process.platform !== "darwin" ||
    process.env.TEST_WORKSPACE === "1"
  )
    return Promise.resolve(false);
  const { href } = url;
  return new Promise<boolean>((done) =>
    execFile("/usr/bin/open", [href], { timeout: 8000 }, (e) => done(!e)),
  );
}
