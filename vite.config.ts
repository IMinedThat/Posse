import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
export default defineConfig({
  plugins: [
    {
      name: "flat-avatar-license",
      buildStart() {
        const license = readFileSync("node_modules/@meowsora/bloub/LICENSE", "utf8");
        const notice = readFileSync("public/third-party/bloub.txt", "utf8").trim();
        const avatar = JSON.parse(readFileSync("node_modules/@meowsora/bloub/package.json", "utf8"));
        if (avatar.license !== "MIT" || !notice.startsWith("MIT License") || license.trim() !== notice)
          this.error("Review the Bloub flat avatar notice before building");
      },
      generateBundle() {
        for (const id of this.getModuleIds()) {
          if (/@meowsora\/bloub\/.*plush/i.test(id.replaceAll("\\", "/")))
            this.error("Only the flat Bloub entry is approved for distribution");
        }
      },
    },
  ],
  define: {
    __ANY_BOT_VERSION__: JSON.stringify(
      JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).version,
    ),
  },
  build: { license: { fileName: "third-party/web-licenses.md" } },
  server: {
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.lab/**"] },
    watch: { ignored: ["**/.lab/**"] },
  },
});
