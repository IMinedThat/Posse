import { ConnectionError, digest } from "./native.ts";
import type { Listing } from "./official.ts";

type Get = (suffix?: string, params?: Record<string, string>) => Promise<any>;
type Action = {
  name: string;
  fields: Record<string, string>;
  required: string[];
  read: (args: Record<string, string>, get: Get) => Promise<unknown>;
};
function textRuns(value: any): string {
  if (!value || typeof value !== "object") return "";
  if (typeof value.textRun?.content === "string") return value.textRun.content;
  return Object.values(value).map(textRuns).join("");
}
function plain(part: any): string {
  if (part?.filename) return "";
  if (part?.mimeType === "text/plain" && part.body?.data)
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  return (part?.parts ?? []).map(plain).filter(Boolean).join("\n");
}
const id = (s: string) => {
  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(s))
    throw new ConnectionError(
      "Enter the file or message ID without the rest of the link.",
    );
  return "/" + s;
};
const actions: Record<string, Action[]> = {
  Gmail: [
    {
      name: "search_messages",
      fields: { query: "Gmail search, for example is:unread" },
      required: ["query"],
      async read({ query }, get) {
        const data = await get("", { q: query, maxResults: "5" });
        return Promise.all(
          (data.messages ?? []).map(async (m: any) => {
            const { snippet, payload } = await get(id(m.id), {
              format: "metadata",
              fields: "snippet,payload(headers)",
            });
            return {
              id: m.id,
              snippet,
              headers: payload?.headers?.filter((h: any) =>
                /^(subject|from|date)$/i.test(h.name),
              ),
            };
          }),
        );
      },
    },
    {
      name: "read_message",
      fields: { messageId: "Message ID from Gmail search" },
      required: ["messageId"],
      async read({ messageId }, get) {
        const { payload, snippet } = await get(id(messageId), {
          format: "full",
        });
        return (
          plain(payload) ||
          "No inline plain text. Preview only: " + (snippet ?? "")
        );
      },
    },
  ],
  "Google Drive": [
    {
      name: "list_files",
      fields: { name: "Part of a file name, or leave blank for recent files" },
      required: [],
      read({ name }, get) {
        return get("", {
          q:
            "trashed = false" +
            (name
              ? " and name contains '" + name.replace(/['\\]/g, "\\$&") + "'"
              : ""),
          fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
          orderBy: "modifiedTime desc",
          pageSize: "25",
        });
      },
    },
  ],
  "Google Sheets": [
    {
      name: "read_cells",
      fields: {
        spreadsheetId: "ID between /d/ and /edit",
        range: "A1 range, for example Sheet1!A1:D10",
      },
      required: ["spreadsheetId", "range"],
      read({ spreadsheetId, range }, get) {
        if (/^\.+$/.test(range))
          throw new ConnectionError("Enter an A1 range.");
        return get(id(spreadsheetId) + "/values/" + encodeURIComponent(range));
      },
    },
  ],
  "Google Docs": [
    {
      name: "read_document",
      fields: { documentId: "ID between /d/ and /edit" },
      required: ["documentId"],
      async read({ documentId }, get) {
        const doc = await get(id(documentId), { includeTabsContent: "true" });
        return doc.title + "\n" + textRuns(doc.tabs);
      },
    },
  ],
  "Google Slides": [
    {
      name: "read_presentation",
      fields: { presentationId: "ID between /d/ and /edit" },
      required: ["presentationId"],
      async read({ presentationId }, get) {
        const deck = await get(id(presentationId), {
          fields: "title,slides(pageElements)",
        });
        return [
          deck.title,
          ...deck.slides.map(
            (s: any, i: number) =>
              "Slide " + (i + 1) + "\n" + textRuns(s.pageElements),
          ),
        ].join("\n");
      },
    },
  ],
  "Google Calendar": [
    {
      name: "list_events",
      fields: {
        query: "Words to find",
        start: "Start with time zone, e.g. 2027-01-01T00:00:00Z",
        end: "End with time zone",
      },
      required: [],
      read({ query, start, end }, get) {
        return get("", {
          timeMin: start || new Date().toISOString(),
          ...(end ? { timeMax: end } : {}),
          ...(query ? { q: query } : {}),
          singleEvents: "true",
          orderBy: "startTime",
          maxResults: "25",
          fields: "items(summary,start,end,location,htmlLink)",
        });
      },
    },
  ],
};
export function googleRead(entry: Listing, get: Get) {
  const choices = actions[entry.name];
  const tools = choices.map(({ name, fields, required }) => {
    const inputSchema = {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(fields).map(([key, description]) => [
          key,
          { type: "string", description },
        ]),
      ),
      required,
      additionalProperties: false,
    };
    const fingerprint = digest(JSON.stringify([entry.url, name, inputSchema]));
    return {
      name,
      description: Object.values(fields).join(". "),
      inputSchema,
      fingerprint,
      former: fingerprint,
    };
  });
  return {
    tools,
    async call(name: string, args: object) {
      const action = choices.find((a) => a.name === name);
      const values = args as Record<string, string>;
      if (
        !action ||
        Object.entries(values).some(
          ([k, v]) =>
            !Object.hasOwn(action.fields, k) ||
            typeof v !== "string" ||
            v.length > 1024,
        ) ||
        action.required.some((k) => !values[k]?.trim())
      )
        throw new ConnectionError(
          "Check the required fields for this Google action.",
        );
      const value = await action.read(values, get);
      return {
        content: [
          {
            type: "text",
            text: typeof value === "string" ? value : JSON.stringify(value),
          },
        ],
        isError: false,
      };
    },
  };
}
