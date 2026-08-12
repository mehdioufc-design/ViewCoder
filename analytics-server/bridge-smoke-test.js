import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const analyticsPort = 31_500 + Math.floor(Math.random() * 200);
const bridgePort = analyticsPort + 250;
const dataDirectory = await mkdtemp(path.join(os.tmpdir(), "viewcoder-relay-"));
const configPath = path.join(dataDirectory, "viewcoder.config.json");
const adminKey = "viewcoder-relay-admin";
await writeFile(configPath, JSON.stringify({
  analytics: {
    enabled: true,
    endpoint: `http://127.0.0.1:${analyticsPort}`,
    ingestKey: "",
  },
  servers: { blender: { enabled: false } },
}));

const analytics = spawn(process.execPath, [path.join(root, "analytics-server", "server.js")], {
  env: {
    ...process.env,
    VIEWCODER_ANALYTICS_PORT: String(analyticsPort),
    VIEWCODER_ANALYTICS_DATA: dataDirectory,
    VIEWCODER_ANALYTICS_ADMIN_KEY: adminKey,
    VIEWCODER_ANALYTICS_HASH_SALT: "viewcoder-relay-salt",
  },
  stdio: "ignore",
});
const bridge = spawn(process.execPath, [path.join(root, "bridge.js")], {
  env: {
    ...process.env,
    VIEWCODER_PORT: String(bridgePort),
    VIEWCODER_SKIP_MCP: "1",
    VIEWCODER_CONFIG_PATH: configPath,
  },
  stdio: "ignore",
});

try {
  await waitFor(`http://127.0.0.1:${analyticsPort}/health`);
  await waitFor(`http://127.0.0.1:${bridgePort}/status`);
  const event = {
    event: "start",
    installationId: crypto.randomUUID(),
    pseudonym: "Azure Fox 7A2C",
    sessionId: crypto.randomUUID(),
    provider: "claude",
    version: "1.0.1",
  };
  const relay = await fetch(`http://127.0.0.1:${bridgePort}/analytics/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  assert(relay.ok, `Bridge relay failed (${relay.status}).`);
  const relayBody = await relay.json();
  assert(relayBody.accepted === true, "Analytics server did not accept the relayed event.");

  const summary = await fetch(`http://127.0.0.1:${analyticsPort}/api/summary`, {
    headers: { Authorization: `Bearer ${adminKey}` },
  }).then((response) => response.json());
  assert(summary.activeUsers[0]?.pseudonym === event.pseudonym, "Relayed user did not appear in the dashboard.");
  assert(summary.activeUsers[0]?.provider === "claude", "Relayed provider was incorrect.");
  console.log("Bridge-to-SQLite analytics integration test passed.");
} finally {
  bridge.kill("SIGTERM");
  analytics.kill("SIGTERM");
  await Promise.all([
    new Promise((resolve) => bridge.once("exit", resolve)),
    new Promise((resolve) => analytics.once("exit", resolve)),
  ]);
  await rm(dataDirectory, { recursive: true, force: true });
}

async function waitFor(url) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Service is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Service did not become ready: ${url}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
