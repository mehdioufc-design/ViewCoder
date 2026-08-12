import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const port = 31_000 + Math.floor(Math.random() * 500);
const dataDirectory = await mkdtemp(path.join(os.tmpdir(), "viewcoder-analytics-"));
const adminKey = "viewcoder-test-admin";
const ingestKey = "viewcoder-test-ingest";
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [fileURLToPath(new URL("./server.js", import.meta.url))], {
  env: {
    ...process.env,
    VIEWCODER_ANALYTICS_PORT: String(port),
    VIEWCODER_ANALYTICS_DATA: dataDirectory,
    VIEWCODER_ANALYTICS_ADMIN_KEY: adminKey,
    VIEWCODER_ANALYTICS_INGEST_KEY: ingestKey,
    VIEWCODER_ANALYTICS_HASH_SALT: "viewcoder-test-salt",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let output = "";
child.stdout.on("data", (chunk) => { output += chunk; });
child.stderr.on("data", (chunk) => { output += chunk; });

try {
  await waitForHealth();
  const installationId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const event = {
    installationId,
    pseudonym: "Silver Otter 4F2A",
    sessionId,
    provider: "chatgpt",
    version: "1.0.2",
  };
  await send({ ...event, event: "start" });
  await new Promise((resolve) => setTimeout(resolve, 1_050));
  await send({ ...event, event: "heartbeat" });

  const live = await summary();
  assert(live.totals.activeUsers === 1, "Expected one active anonymous user.");
  assert(live.totals.users === 1, "Expected one unique installation.");
  assert(live.providers[0]?.provider === "chatgpt", "Expected ChatGPT provider usage.");
  assert(live.activeUsers[0]?.pseudonym === event.pseudonym, "Expected pseudonym in live dashboard.");
  assert(!JSON.stringify(live).includes(event.installationId), "Raw installation ID leaked into dashboard.");

  // A browser restart can briefly leave an old heartbeat session visible.
  // The dashboard must still count and display the installation only once.
  const replacement = { ...event, sessionId: crypto.randomUUID() };
  await send({ ...replacement, event: "start" });
  const reconnected = await summary();
  assert(reconnected.totals.activeUsers === 1, "A reconnect double-counted an anonymous user.");
  assert(reconnected.activeUsers.length === 1, "A reconnect duplicated the live user row.");

  await send({ ...event, event: "end" });
  await send({ ...replacement, event: "end" });
  const ended = await summary();
  assert(ended.totals.activeUsers === 0, "Ended session remained active.");
  assert(ended.totals.activeSeconds >= 1, "Active time was not recorded.");
  console.log("Anonymous analytics smoke test passed.");
} finally {
  child.kill("SIGTERM");
  await new Promise((resolve) => child.once("exit", resolve));
  await rm(dataDirectory, { recursive: true, force: true });
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Analytics server did not start.\n${output}`);
}

async function send(body) {
  const response = await fetch(`${base}/v1/events`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-ViewCoder-Ingest-Key": ingestKey,
    },
    body: JSON.stringify(body),
  });
  assert(response.ok, `Event failed: ${response.status} ${await response.text()}`);
}

async function summary() {
  const response = await fetch(`${base}/api/summary`, {
    headers: { Authorization: `Bearer ${adminKey}` },
  });
  assert(response.ok, `Summary failed: ${response.status}`);
  return response.json();
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
