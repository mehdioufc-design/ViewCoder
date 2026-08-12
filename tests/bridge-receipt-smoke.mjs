import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = 32_000 + Math.floor(Math.random() * 1_000);
const temp = await mkdtemp(path.join(os.tmpdir(), "viewcoder-receipt-"));
const configPath = path.join(temp, "viewcoder.config.json");
await writeFile(
  configPath,
  JSON.stringify({
    analytics: { enabled: false },
    servers: {
      blender: {
        enabled: true,
        command: process.execPath,
        args: [path.join(root, "tests", "fake-blender-mcp.mjs")],
      },
    },
  }),
);

const child = spawn(process.execPath, [path.join(root, "bridge.js")], {
  cwd: root,
  env: {
    ...process.env,
    VIEWCODER_PORT: String(port),
    VIEWCODER_CONFIG_PATH: configPath,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", (chunk) => { output += chunk; });
child.stderr.on("data", (chunk) => { output += chunk; });

try {
  await waitForTool();
  const request = {
    sessionId: "receipt-session",
    requestId: "receipt-session:execute-1",
    tool: "blender/execute_blender_code",
    arguments: { code: "value = 42" },
    source: { provider: "test", promptRevision: "receipt-1" },
  };
  const queued = await jsonFetch("/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  assert(queued.jobId > 0, "Bridge did not return a job id.");

  const completed = await waitForReceipt(queued.jobId, request.sessionId);
  assert(
    completed.result?.ok === true,
    `Completed Blender receipt was not successful: ${JSON.stringify(completed)}\n${output}`,
  );
  assert(completed.result?.text?.includes('"value":42'), "Completed receipt lost its tool output.");

  const duplicate = await jsonFetch("/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  assert(duplicate.duplicate === true, "Idempotent retry was not recognized.");
  assert(duplicate.jobId === queued.jobId, "Idempotent retry changed the job id.");
  assert(duplicate.result?.text === completed.result.text, "Idempotent retry did not reclaim the cached result.");

  const wrongSession = await fetch(
    `http://127.0.0.1:${port}/jobs/${queued.jobId}?sessionId=another-chat`,
  );
  assert(wrongSession.status === 404, "A receipt leaked across chat sessions.");
  console.log("Persistent bridge receipt smoke test passed.");
} finally {
  if (child.exitCode == null) {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
    } else {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 5_000)),
      ]);
    }
  }
  await rm(temp, { recursive: true, force: true });
}

async function waitForTool() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const tools = await jsonFetch("/tools");
      if (tools.tools?.some((tool) => tool.name === "blender/execute_blender_code")) return;
    } catch {
      // Bridge or fake Blender MCP is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Bridge did not advertise the fake Blender tool.\n${output}`);
}

async function waitForReceipt(jobId, sessionId) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await fetch(
      `http://127.0.0.1:${port}/jobs/${jobId}?sessionId=${encodeURIComponent(sessionId)}`,
    );
    if (response.status === 200) return response.json();
    if (response.status !== 202) {
      throw new Error(`Receipt lookup failed (${response.status}): ${await response.text()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for the cached job receipt.");
}

async function jsonFetch(pathname, options) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
