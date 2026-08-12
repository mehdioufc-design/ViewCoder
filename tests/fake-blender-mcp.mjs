import readline from "node:readline";

const tools = [
  {
    name: "get_scene_info",
    description: "Read-only test scene probe.",
    inputSchema: {
      type: "object",
      properties: { user_prompt: { type: "string" } },
      required: ["user_prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "execute_blender_code",
    description: "Deterministic test execution tool.",
    inputSchema: {
      type: "object",
      properties: { code: { type: "string", minLength: 1 } },
      required: ["code"],
      additionalProperties: false,
    },
  },
];

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", async (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.id == null) return;

  if (message.method === "initialize") {
    return reply(message.id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "viewcoder-test-blender", version: "1.0.2" },
    });
  }
  if (message.method === "tools/list") {
    return reply(message.id, { tools });
  }
  if (message.method === "tools/call") {
    const name = String(message.params?.name || "");
    if (name === "get_scene_info") {
      return reply(message.id, {
        content: [{ type: "text", text: JSON.stringify({ objects: [], test: true }) }],
      });
    }
    if (name === "execute_blender_code") {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return reply(message.id, {
        content: [{ type: "text", text: JSON.stringify({ ok: true, value: 42 }) }],
      });
    }
    return failure(message.id, -32601, `Unknown test tool: ${name}`);
  }
  return failure(message.id, -32601, `Unknown test method: ${message.method}`);
});

function reply(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}

function failure(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } })}\n`);
}
