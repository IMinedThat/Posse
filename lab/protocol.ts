import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

// Responses and Chat Completions wire format for a single explicit tool or text response.
export async function respond(
  res: ServerResponse,
  chat: boolean,
  stream: boolean,
  id: string,
  fn: { name?: string; arguments: string; mcp?: boolean },
  answer: string,
  chunks: string[],
) {
  const { mcp, ...wire } = fn;
  const invoke = fn.name;
  const tc = { id: "call_" + id, type: "function", function: wire };
  const common = {
    id,
    model: "local-test",
    created: Math.floor(Date.now() / 1000),
  };
  const reason = invoke ? "tool_calls" : "stop";
  if (chat && !stream)
    return res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        ...common,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: invoke ? null : answer,
              tool_calls: invoke ? [tc] : undefined,
            },
            finish_reason: reason,
          },
        ],
      }),
    );
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  const send = (data: any) =>
    res.write("data: " + JSON.stringify(data) + "\n\n");
  if (chat) {
    const delta = (delta: any, finish_reason: string | null = null) =>
      send({
        ...common,
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta, finish_reason }],
      });
    delta({ role: "assistant" });
    if (invoke) delta({ tool_calls: [{ ...tc, index: 0 }] });
    else
      for (const content of chunks) {
        delta({ content });
        await delay(100);
      }
    delta({}, reason);
    res.end("data: [DONE]\n\n");
    return;
  }
  const item = invoke
    ? {
        id: "fc_" + id,
        type: "function_call",
        namespace:
          mcp ||
          invoke === "request_file" ||
          invoke === "read_note" ||
          invoke === "search_openai_docs"
            ? "mcp__notes"
            : undefined,
        call_id: tc.id,
        ...wire,
      }
    : {
        id: "msg_" + id,
        type: "message",
        role: "assistant",
        content: [] as any[],
      };
  send({
    type: "response.created",
    response: { id, status: "in_progress" },
  });
  send({ type: "response.output_item.added", output_index: 0, item });
  if (!invoke) {
    for (const delta of chunks) {
      send({
        type: "response.output_text.delta",
        item_id: item.id,
        output_index: 0,
        content_index: 0,
        delta,
      });
      await delay(100);
    }
    item.content?.push({
      type: "output_text",
      text: answer,
      annotations: [],
    });
  }
  send({ type: "response.output_item.done", output_index: 0, item });
  send({
    type: "response.completed",
    response: { id, status: "completed", output: [item] },
  });
  res.end();
}
