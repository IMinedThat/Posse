// A form is valid only for the exact inspected publisher URL and tool pair.
export const official = [
  [
    "Linear",
    "https://mcp.linear.app/mcp/readonly",
    "Look up issues and projects",
  ],
  [
    "Cloudflare Docs",
    "https://docs.mcp.cloudflare.com/mcp",
    "Search Cloudflare documentation",
    "search_cloudflare_documentation",
    "query",
  ],
  [
    "AWS Knowledge",
    "https://knowledge-mcp.global.api.aws/",
    "List available AWS regions",
    "aws___list_regions",
    "empty",
  ],
  [
    "LangChain Docs",
    "https://docs.langchain.com/mcp",
    "Search LangChain guides and examples",
    "search_docs_by_lang_chain",
    "query",
  ],
  [
    "MCP Docs",
    "https://modelcontextprotocol.io/mcp",
    "Search the Model Context Protocol reference",
    "search_model_context_protocol",
    "query",
  ],
  [
    "Svelte Docs",
    "https://mcp.svelte.dev/mcp",
    "Browse the Svelte documentation index",
    "list-sections",
    "empty",
  ],
] as const;
export function formFor(item?: { url?: string; tool?: string }) {
  if (!item?.tool) return;
  return official.find(
    (entry) => entry[1] === item.url && entry[3] === item.tool,
  );
}
export function toolQuery(
  item: { url?: string; tool?: string },
  input: string,
) {
  const kind = formFor(item)?.[4];
  return kind === "empty"
    ? "{}"
    : kind === "query"
      ? JSON.stringify({ query: input.trim() })
      : input.trim();
}
