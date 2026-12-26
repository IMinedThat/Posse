import { generate, type Source, type Usage } from "./inference.ts";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";

export async function bridge(
  messages: { role: string; content: string }[],
  modelPath: string,
  home?: string,
  source?: Source,
  meter: (usage: Usage) => void = () => {},
  onDelta?: (text: string) => void,
) {
  // Hermes restores the original endpoint together with the native session.
  // Reserve that loopback port before resuming. Never fall back to another listener.
  const path = home && home + "/bridge.json";
  const saved =
    path && existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : undefined;
  const key = saved?.key ?? randomUUID();
  let used = false,
    completed = false,
    problem: unknown;
  const server = createServer(async (req, res) => {
    const url = req.url?.split("?")[0];
    const chat = url === "/" + key + "/v1/chat/completions";
    const claude = url === "/" + key + "/v1/messages";
    const gemini =
      url ===
      "/" + key + "/v1beta/models/gemini-2.5-flash:streamGenerateContent";
    if (
      req.method !== "POST" ||
      (!chat && !claude && !gemini && url !== "/" + key + "/v1/responses") ||
      used
    ) {
      res.writeHead(404).end();
      return;
    }
    used = true;
    req.resume();
    const abort = new AbortController();
    res.once("close", () => abort.abort());
    const stream = generate(messages, modelPath, abort.signal, meter, source);
    if (claude || gemini) {
      const event = (type: string, data: object) =>
        res.write(
          "event: " +
            type +
            "\ndata: " +
            JSON.stringify({ type, ...data }) +
            "\n\n",
        );
      res.writeHead(200, { "content-type": "text/event-stream" });
      try {
        if (claude) {
          event("message_start", {
            message: {
              id: "msg_" + randomUUID(),
              type: "message",
              role: "assistant",
              model: "local",
              content: [],
              stop_reason: null,
              usage: { input_tokens: 0, output_tokens: 0 },
            },
          });
          event("content_block_start", {
            index: 0,
            content_block: { type: "text", text: "" },
          });
        }
        let text = "";
        for await (const part of stream) {
          text += part;
          onDelta?.(part);
          if (claude)
            event("content_block_delta", {
              index: 0,
              delta: { type: "text_delta", text: part },
            });
          else
            res.write(
              "data: " +
                JSON.stringify({
                  candidates: [
                    {
                      index: 0,
                      content: { role: "model", parts: [{ text: part }] },
                    },
                  ],
                }) +
                "\n\n",
            );
        }
        if (!text.trim()) throw Error("Empty reply");
        completed = true;
        if (claude) {
          event("content_block_stop", { index: 0 });
          event("message_delta", {
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 0 },
          });
          event("message_stop", {});
        } else
          res.write(
            'data: {"candidates":[{"index":0,"finishReason":"STOP"}]}\n\n',
          );
        res.end();
      } catch (e) {
        problem = e;
        res.destroy();
      }
      return;
    }
    const id = "resp_" + randomUUID();
    const item = {
      id: "msg_" + randomUUID(),
      type: "message",
      role: "assistant",
      content: [] as object[],
    };
    const send = (event: object) =>
      res.write("data: " + JSON.stringify(event) + "\n\n");
    res.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (delta: object, finish_reason: string | null = null) =>
      send({
        id,
        model: "local-test",
        created: Math.floor(Date.now() / 1000),
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta, finish_reason }],
      });
    if (chat) chunk({ role: "assistant" });
    else
      send({
        type: "response.created",
        response: { id, status: "in_progress" },
      });
    if (!chat)
      send({ type: "response.output_item.added", output_index: 0, item });
    let text = "";
    try {
      for await (const part of stream) {
        onDelta?.(part);
        text += part;
        if (chat) {
          chunk({ content: part });
          continue;
        }
        send({
          type: "response.output_text.delta",
          item_id: item.id,
          output_index: 0,
          content_index: 0,
          delta: part,
        });
      }
      if (!text.trim()) throw Error("No generation");
      completed = true;
      if (chat) {
        chunk({}, "stop");
        res.end("data: [DONE]\n\n");
        return;
      }
      item.content.push({ type: "output_text", text, annotations: [] });
      send({ type: "response.output_item.done", output_index: 0, item });
      send({
        type: "response.completed",
        response: { id, status: "completed", output: [item] },
      });
      res.end();
    } catch (e) {
      problem = e;
      res.destroy();
    }
  });
  server.listen(saved?.port ?? 0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("Bridge failed");
  if (home && path && !saved) {
    try {
      mkdirSync(home, { recursive: true, mode: 0o700 });
      writeFileSync(path, JSON.stringify({ port: addr.port, key }), {
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      server.close();
      throw error;
    }
  }
  return {
    get started() {
      return used;
    },
    get completed() {
      return completed;
    },
    // The engine only learns that no answer came. This is why.
    get problem() {
      return problem;
    },
    base: "http://127.0.0.1:" + addr.port + "/" + key + "/v1",
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
