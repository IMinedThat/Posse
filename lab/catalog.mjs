import assert from "node:assert/strict";
export async function catalog({ page, click }) {
  await click("Marketplace");
  const dialog = page.getByRole("dialog");
  for (const [name, needle, query] of [
    ["LangChain Docs", /langchain/i, "LangGraph"],
    ["MCP Docs", /modelcontextprotocol|MCP/i, "tools"],
    ["Svelte Docs", /svelte/i],
    ["Cloudflare Docs", /cloudflare.com/i, "Workers KV"],
    ["AWS Knowledge", /us-east-1/],
  ]) {
    await dialog.getByPlaceholder("Find integrations").fill(name);
    await dialog.locator(".connection", { hasText: name }).click();
    await click("Inspect tools");
    await click("Install for all bots");
    if (query) await dialog.getByLabel("Search " + name).fill(query);
    await click("Run once");
    await dialog.locator(".receipt pre").waitFor({ timeout: 40000 });
    assert.match(await dialog.locator(".receipt pre").innerText(), needle);
    console.log(name, "verified read");
    await click("All integrations");
  }
}
