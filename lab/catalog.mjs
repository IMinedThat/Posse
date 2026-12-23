import assert from "node:assert/strict";
import { official } from "../controller/official.ts";

// Adds every service that needs no account and runs one harmless search with
// the real publisher. Needs the internet, so it isn't part of the usual run.
const soon = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
const tries = {
  "Web search": [{ "Search the web for": "northern lights" }, /https?:/],
  Flights: [{ From: "Lisbon", To: "Rome", Leave: soon }, /LIS/],
  "Facts and math": [{ "What do you want to know?": "12 miles in km" }, /19/],
  "Claude Docs": [{ "Search Claude Docs": "streaming" }, /claude\.com/],
  "Claude Code Docs": [{ "Search Claude Code Docs": "hooks" }, /hook/i],
  "Hugging Face": [{ "Model or dataset": "openai/whisper-tiny" }, /whisper/],
  "Cloudflare Docs": [{ "Search Cloudflare Docs": "Workers KV" }, /cloudflare/],
  "AWS Knowledge": [{ "Search AWS Knowledge": "S3 versioning" }, /S3/],
  "Bun Docs": [{ "Search Bun Docs": "http server" }, /bun\.com/],
  "Nuxt Docs": [{ "Search Nuxt Docs": "routing" }, /docs/],
  "LangChain Docs": [{ "Search LangChain Docs": "LangGraph" }, /langchain/i],
  "Resend Docs": [{ "Search Resend Docs": "domains" }, /resend/i],
  "Zapier Docs": [{ "Search Zapier Docs": "triggers" }, /zapier/i],
  "MCP Docs": [{ "Search MCP Docs": "tools" }, /MCP/i],
  "Svelte Docs": [{}, /svelte/i],
};
export async function catalog({ page, click }) {
  const open = official.filter((entry) => !entry.account);
  assert.deepEqual(open.map((e) => e.name).sort(), Object.keys(tries).sort());
  await click("Marketplace");
  const dialog = page.getByRole("dialog");
  const failed = [];
  for (const { name } of open) {
    const [boxes, needle] = tries[name];
    try {
      await dialog.getByPlaceholder("Find integrations").fill(name);
      await dialog.locator(".connection", { hasText: name }).first().click();
      await click("Add for all bots");
      await dialog
        .getByText("Added for all your bots.")
        .waitFor({ timeout: 30000 });
      for (const [label, value] of Object.entries(boxes))
        await dialog.getByLabel(label, { exact: true }).fill(value);
      await click("Try it");
      await dialog.locator(".receipt pre").waitFor({ timeout: 60000 });
      assert.match(await dialog.locator(".receipt pre").innerText(), needle);
      console.log(name, "answered");
    } catch (e) {
      failed.push(name);
      console.log(
        name,
        "FAILED",
        await dialog.locator('[role="alert"]').allInnerTexts(),
        String(e).split("\n")[0],
      );
    }
    await click("All integrations");
  }
  assert.deepEqual(failed, []);
}
