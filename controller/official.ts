import type { Shelf } from "./app-actions.ts";

// Direct Google reads use fixed REST methods. MCP actions must carry a
// read-only annotation at discovery and again at execution.
type Ask = {
  label: string;
  hint?: string;
  optional?: true;
  // How the service writes a day. The box is always a normal date picker.
  day?: "2027-01-31" | "31/01/2027";
};
export type Listing = {
  name: string;
  url: string;
  about: string;
  group: Shelf;
  words?: string;
  // The one tool to add, what to ask for, and what Posse fills in itself.
  tool?: string;
  ask?: Record<string, Ask>;
  fixed?: Record<string, unknown>;
  copy?: Record<string, string>;
  // Default to issuer-pinned OAuth discovery unless a service needs its own setup.
  account?: {
    method?: "google" | "github";
    issuer: string;
    scope: string;
    note?: string;
  };
  // What to suggest once the person has signed in.
  prefer?: string;
};
const query = (label: string): Record<string, Ask> => ({ query: { label } });
function google(
  name: string,
  url: string,
  scope: string,
  about: string,
  words: string,
): Listing {
  return {
    name,
    url,
    about,
    words,
    group: "Google Workspace",
    account: {
      method: "google",
      issuer: "https://accounts.google.com",
      scope: "https://www.googleapis.com/auth/" + scope + ".readonly",
    },
  };
}
export const official: Listing[] = [
  google(
    "Gmail",
    "https://gmail.googleapis.com/gmail/v1/users/me/messages",
    "gmail",
    "Search mail and read messages",
    "google email inbox",
  ),
  google(
    "Google Drive",
    "https://www.googleapis.com/drive/v3/files",
    "drive.metadata",
    "List files or find them by name",
    "folders documents metadata",
  ),
  google(
    "Google Sheets",
    "https://sheets.googleapis.com/v4/spreadsheets",
    "spreadsheets",
    "Read a range of cells",
    "spreadsheet values",
  ),
  google(
    "Google Docs",
    "https://docs.googleapis.com/v1/documents",
    "documents",
    "Read document text",
    "documents",
  ),
  google(
    "Google Calendar",
    "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    "calendar.events",
    "Find events on your primary calendar",
    "meetings schedule",
  ),
  google(
    "Google Slides",
    "https://slides.googleapis.com/v1/presentations",
    "presentations",
    "Read slide text",
    "presentation deck",
  ),
  {
    name: "GitHub",
    url: "https://api.githubcopilot.com/mcp/readonly",
    about: "Find repositories, issues and pull requests",
    group: "For developers",
    words: "code git PR developer",
    prefer: "search_repositories",
    account: {
      method: "github",
      issuer: "https://github.com",
      scope: "",
      note: "Use a short-lived fine-grained personal access token for selected repositories. Give only read access to the issues, pull requests or contents you need. Revoke it in GitHub settings.",
    },
  },
  {
    name: "Wispr Flow",
    prefer: "search_meetings",
    url: "https://api.wisprflow.ai/connect/mcp",
    about: "Find meeting notes and transcripts",
    group: "Mail and meetings",
    words: "notetaker calls",
    account: {
      issuer: "https://mcp-auth.wisprflow.com",
      scope: "openid offline_access",
      note: "Requires Notetaker and MCP access in Wispr Flow. Authorization covers your account, including existing meetings.",
    },
  },
  {
    name: "Web search",
    url: "https://mcp.exa.ai/mcp",
    about: "Search the web with Exa",
    group: "Everyday",
    words: "exa internet news google find",
    tool: "web_search_exa",
    ask: query("Search the web for"),
    copy: { objective: "query" },
    fixed: { numResults: 5 },
  },
  {
    name: "Flights",
    url: "https://mcp.kiwi.com/",
    about: "Find flights and prices on Kiwi.com",
    group: "Everyday",
    words: "kiwi travel airline trip plane",
    tool: "search-flight",
    ask: {
      flyFrom: { label: "From", hint: "City or airport" },
      flyTo: { label: "To", hint: "City or airport" },
      departureDate: { label: "Leave", day: "31/01/2027" },
      returnDate: {
        label: "Come back",
        day: "31/01/2027",
        optional: true,
      },
    },
    fixed: { currency: "USD" },
  },
  {
    name: "Facts and math",
    url: "https://agenttools.wolfram.com/mcp",
    about: "Calculate or look up facts with Wolfram|Alpha",
    group: "Everyday",
    words: "wolfram alpha science convert units calculator",
    tool: "WolframAlpha",
    ask: query("What do you want to know?"),
  },
  {
    name: "Notion",
    url: "https://mcp.notion.com/mcp",
    about: "Search and read your pages",
    group: "Files and notes",
    words: "notes wiki documents",
    account: { issuer: "https://mcp.notion.com", scope: "default" },
    prefer: "notion-search",
  },
  {
    name: "Linear",
    url: "https://mcp.linear.app/mcp/readonly",
    about: "Look up issues and projects",
    group: "Tasks and projects",
    words: "tasks bugs tickets",
    account: { issuer: "https://mcp.linear.app", scope: "read" },
    prefer: "list_issues",
  },
  {
    name: "Todoist",
    url: "https://ai.todoist.net/mcp",
    about: "Look up your tasks",
    group: "Tasks and projects",
    words: "to do list reminders",
    account: {
      issuer: "https://todoist.com",
      scope: "data:read_write",
      note: "Todoist’s page asks for full access because it has no smaller choice here. Posse still only uses tools that read.",
    },
    prefer: "find-tasks",
  },
  {
    name: "Calendly",
    url: "https://mcp.calendly.com/",
    about: "Check your booked meetings and availability",
    group: "Mail and meetings",
    words: "calendar schedule booking",
    account: {
      issuer: "https://calendly.com/",
      scope: "mcp:scheduling:read",
    },
  },
  {
    name: "Granola",
    prefer: "search_meetings",
    url: "https://mcp.granola.ai/mcp",
    about: "Search your meeting notes",
    group: "Mail and meetings",
    words: "calls transcripts",
    account: { issuer: "https://mcp-auth.granola.ai", scope: "mcp" },
  },
  {
    name: "Airtable",
    url: "https://mcp.airtable.com/mcp",
    about: "Look up records in your bases",
    group: "Files and notes",
    words: "database spreadsheet tables",
    account: {
      issuer: "https://airtable.com/oauth2/v1",
      scope: "data.records:read schema.bases:read workspacesAndBases:read",
    },
  },
  {
    name: "Canva",
    url: "https://mcp.canva.com/mcp",
    about: "Find your designs",
    group: "Files and notes",
    words: "presentation graphics images",
    account: {
      issuer: "https://mcp.canva.com",
      scope: "profile:read design:meta:read design:content:read folder:read",
    },
    prefer: "search-designs",
  },
  {
    name: "Sentry",
    url: "https://mcp.sentry.dev/mcp",
    about: "Look up errors in your apps",
    group: "For developers",
    words: "crash bugs monitoring",
    account: { issuer: "https://mcp.sentry.dev", scope: "org:read" },
  },
  {
    name: "Claude Docs",
    url: "https://platform.claude.com/docs/mcp",
    about: "Search the Claude developer guides",
    group: "For developers",
    words: "anthropic api",
    tool: "search_docs",
    ask: query("Search Claude Docs"),
    fixed: { limit: 5 },
  },
  {
    name: "Claude Code Docs",
    url: "https://code.claude.com/docs/mcp",
    about: "Search the Claude Code guides",
    group: "For developers",
    words: "anthropic",
    tool: "search_claude_code_docs",
    ask: query("Search Claude Code Docs"),
  },
  {
    name: "Hugging Face",
    url: "https://huggingface.co/mcp",
    about: "Look up a model or dataset",
    group: "For developers",
    words: "ai machine learning",
    tool: "hub_repo_details",
    ask: {
      repo_ids: { label: "Model or dataset", hint: "openai/whisper-large-v3" },
    },
  },
  {
    name: "Cloudflare Docs",
    url: "https://docs.mcp.cloudflare.com/mcp",
    about: "Search Cloudflare documentation",
    group: "For developers",
    words: "workers hosting",
    tool: "search_cloudflare_documentation",
    ask: query("Search Cloudflare Docs"),
  },
  {
    name: "AWS Knowledge",
    url: "https://knowledge-mcp.global.api.aws/",
    about: "Search Amazon Web Services guides",
    group: "For developers",
    words: "amazon cloud",
    tool: "aws___search_documentation",
    ask: { search_phrase: { label: "Search AWS Knowledge" } },
  },
  {
    name: "Bun Docs",
    url: "https://bun.com/docs/mcp",
    about: "Search the Bun documentation",
    group: "For developers",
    words: "javascript",
    tool: "search_bun",
    ask: query("Search Bun Docs"),
    fixed: { limit: 5 },
  },
  {
    name: "Nuxt Docs",
    url: "https://nuxt.com/mcp",
    about: "Search the Nuxt documentation",
    group: "For developers",
    words: "vue",
    tool: "search-documentation",
    ask: query("Search Nuxt Docs"),
  },
  {
    name: "LangChain Docs",
    url: "https://docs.langchain.com/mcp",
    about: "Search LangChain guides and examples",
    group: "For developers",
    tool: "search_docs_by_lang_chain",
    ask: query("Search LangChain Docs"),
  },
  {
    name: "Resend Docs",
    url: "https://resend.com/docs/mcp",
    about: "Search the Resend email guides",
    group: "For developers",
    tool: "search_resend",
    ask: query("Search Resend Docs"),
  },
  {
    name: "Zapier Docs",
    url: "https://docs.zapier.com/mcp",
    about: "Search the Zapier developer guides",
    group: "For developers",
    words: "automation",
    tool: "search_zapier",
    ask: query("Search Zapier Docs"),
  },
  {
    name: "MCP Docs",
    url: "https://modelcontextprotocol.io/mcp",
    about: "Search the Model Context Protocol reference",
    group: "For developers",
    tool: "search_model_context_protocol",
    ask: query("Search MCP Docs"),
  },
  {
    name: "Svelte Docs",
    url: "https://mcp.svelte.dev/mcp",
    about: "Browse the Svelte documentation index",
    group: "For developers",
    tool: "list-sections",
    ask: {},
  },
];
export const listed = (url?: string) =>
  official.find((entry) => entry.url === url);
export const host = (url: string) =>
  new URL(url).hostname.replace(/^(?:www|mcp|docs\.mcp)\./, "");
