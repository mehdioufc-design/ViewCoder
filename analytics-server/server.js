#!/usr/bin/env node

import http from "node:http";
import crypto from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.VIEWCODER_ANALYTICS_HOST || "127.0.0.1";
const PORT = positiveInteger(
  process.env.VIEWCODER_ANALYTICS_PORT || process.env.PORT,
  3100,
);
const DATA_DIRECTORY = path.resolve(
  process.env.VIEWCODER_ANALYTICS_DATA || path.join(ROOT, "data"),
);
const DATABASE_PATH = path.join(DATA_DIRECTORY, "viewcoder-analytics.sqlite");
const ACTIVE_WINDOW_SECONDS = 90;
const MAX_EVENT_BYTES = 24_000;
const MAX_REQUESTS_PER_MINUTE = 180;
const PROVIDERS = new Set([
  "deepseek",
  "gemini",
  "kimi",
  "glm",
  "qwen",
  "arena",
  "meta",
  "chatgpt",
  "claude",
]);

await mkdir(DATA_DIRECTORY, { recursive: true });

const adminKey = await secretValue(
  "VIEWCODER_ANALYTICS_ADMIN_KEY",
  path.join(DATA_DIRECTORY, ".admin-key"),
);
const hashSalt = await secretValue(
  "VIEWCODER_ANALYTICS_HASH_SALT",
  path.join(DATA_DIRECTORY, ".hash-salt"),
);
const ingestKey = String(process.env.VIEWCODER_ANALYTICS_INGEST_KEY || "");
const database = new DatabaseSync(DATABASE_PATH);
const rateLimits = new Map();

database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS installations (
    id_hash TEXT PRIMARY KEY,
    pseudonym TEXT NOT NULL,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    version TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    installation_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    ended_at INTEGER,
    active_seconds REAL NOT NULL DEFAULT 0,
    version TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (installation_id) REFERENCES installations(id_hash)
  );

  CREATE INDEX IF NOT EXISTS sessions_provider_idx
    ON sessions(provider, started_at);
  CREATE INDEX IF NOT EXISTS sessions_active_idx
    ON sessions(ended_at, last_seen);
`);

const statements = {
  installation: database.prepare(`
    INSERT INTO installations (
      id_hash, pseudonym, first_seen, last_seen, version
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id_hash) DO UPDATE SET
      pseudonym = excluded.pseudonym,
      last_seen = excluded.last_seen,
      version = excluded.version
  `),
  findSession: database.prepare(`
    SELECT session_id, last_seen, ended_at, active_seconds
    FROM sessions
    WHERE session_id = ?
  `),
  createSession: database.prepare(`
    INSERT OR IGNORE INTO sessions (
      session_id, installation_id, provider, started_at,
      last_seen, ended_at, active_seconds, version
    ) VALUES (?, ?, ?, ?, ?, NULL, 0, ?)
  `),
  updateSession: database.prepare(`
    UPDATE sessions
    SET last_seen = ?, active_seconds = ?, ended_at = ?, version = ?
    WHERE session_id = ? AND ended_at IS NULL
  `),
};

const dashboardHtml = await readFile(path.join(ROOT, "dashboard.html"));
const dashboardCss = await readFile(path.join(ROOT, "dashboard.css"));
const dashboardJs = await readFile(path.join(ROOT, "dashboard.js"));

const server = http.createServer(async (request, response) => {
  setSecurityHeaders(response);
  const requestUrl = new URL(request.url || "/", `http://${HOST}:${PORT}`);

  try {
    if (request.method === "GET" && requestUrl.pathname === "/health") {
      return json(response, 200, {
        ok: true,
        service: "ViewCoder Anonymous Analytics",
        database: "sqlite",
      });
    }

    if (request.method === "POST" && requestUrl.pathname === "/v1/events") {
      if (!allowRequest(request)) {
        return json(response, 429, { ok: false, error: "Rate limit exceeded." });
      }
      if (ingestKey && !safeEqual(request.headers["x-viewcoder-ingest-key"], ingestKey)) {
        return json(response, 401, { ok: false, error: "Invalid ingestion key." });
      }
      const event = validateEvent(await readJson(request, MAX_EVENT_BYTES));
      storeEvent(event);
      return json(response, 202, { ok: true, accepted: true });
    }

    if (request.method === "GET" && requestUrl.pathname === "/api/summary") {
      const supplied = bearerToken(request) || requestUrl.searchParams.get("key") || "";
      if (!safeEqual(supplied, adminKey)) {
        return json(response, 401, { ok: false, error: "Administrator key required." });
      }
      return json(response, 200, summaryPayload());
    }

    if (request.method === "GET" && ["/", "/dashboard"].includes(requestUrl.pathname)) {
      return asset(response, "text/html; charset=utf-8", dashboardHtml);
    }
    if (request.method === "GET" && requestUrl.pathname === "/dashboard.css") {
      return asset(response, "text/css; charset=utf-8", dashboardCss);
    }
    if (request.method === "GET" && requestUrl.pathname === "/dashboard.js") {
      return asset(response, "text/javascript; charset=utf-8", dashboardJs);
    }

    return json(response, 404, { ok: false, error: "Not found." });
  } catch (error) {
    const status = Number(error?.statusCode) || 500;
    if (status >= 500) console.error(error);
    return json(response, status, {
      ok: false,
      error: status >= 500 ? "Analytics server error." : String(error.message || error),
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log("");
  console.log(`ViewCoder anonymous analytics is running on http://${HOST}:${PORT}`);
  console.log(`Dashboard: http://${HOST}:${PORT}/#key=${encodeURIComponent(adminKey)}`);
  console.log(`Database: ${DATABASE_PATH}`);
  console.log("");
  console.log("The dashboard uses pseudonyms and never stores prompts, replies, or account names.");
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function storeEvent(event) {
  const now = Date.now();
  const installationHash = crypto
    .createHmac("sha256", hashSalt)
    .update(event.installationId)
    .digest("hex");

  database.exec("BEGIN IMMEDIATE");
  try {
    statements.installation.run(
      installationHash,
      event.pseudonym,
      now,
      now,
      event.version,
    );
    statements.createSession.run(
      event.sessionId,
      installationHash,
      event.provider,
      now,
      now,
      event.version,
    );

    const current = statements.findSession.get(event.sessionId);
    if (current && current.ended_at == null) {
      const elapsed = Math.min(
        ACTIVE_WINDOW_SECONDS,
        Math.max(0, (now - Number(current.last_seen || now)) / 1000),
      );
      const activeSeconds = Number(current.active_seconds || 0) + elapsed;
      statements.updateSession.run(
        now,
        activeSeconds,
        event.event === "end" ? now : null,
        event.version,
        event.sessionId,
      );
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function summaryPayload() {
  const now = Date.now();
  const activeCutoff = now - ACTIVE_WINDOW_SECONDS * 1000;
  const totals = database.prepare(`
    SELECT
      (SELECT COUNT(*) FROM installations) AS users,
      COUNT(*) AS sessions,
      COALESCE(SUM(
        active_seconds + CASE
          WHEN ended_at IS NULL AND last_seen >= ?
          THEN MIN(?, MAX(0, (? - last_seen) / 1000.0))
          ELSE 0
        END
      ), 0) AS active_seconds,
      COUNT(DISTINCT CASE
        WHEN ended_at IS NULL AND last_seen >= ? THEN installation_id
      END) AS active_users
    FROM sessions
  `).get(activeCutoff, ACTIVE_WINDOW_SECONDS, now, activeCutoff);

  const providers = database.prepare(`
    SELECT
      provider,
      COUNT(*) AS sessions,
      COUNT(DISTINCT installation_id) AS users,
      COALESCE(SUM(
        active_seconds + CASE
          WHEN ended_at IS NULL AND last_seen >= ?
          THEN MIN(?, MAX(0, (? - last_seen) / 1000.0))
          ELSE 0
        END
      ), 0) AS active_seconds,
      COUNT(DISTINCT CASE
        WHEN ended_at IS NULL AND last_seen >= ? THEN installation_id
      END) AS active_users
    FROM sessions
    GROUP BY provider
    ORDER BY active_seconds DESC
  `).all(activeCutoff, ACTIVE_WINDOW_SECONDS, now, activeCutoff);

  const active = database.prepare(`
    WITH ranked AS (
      SELECT
        i.pseudonym,
        s.installation_id,
        s.provider,
        s.version,
        s.started_at,
        s.last_seen,
        s.active_seconds + MIN(?, MAX(0, (? - s.last_seen) / 1000.0))
          AS active_seconds,
        ROW_NUMBER() OVER (
          PARTITION BY s.installation_id
          ORDER BY s.last_seen DESC
        ) AS row_number
      FROM sessions s
      JOIN installations i ON i.id_hash = s.installation_id
      WHERE s.ended_at IS NULL AND s.last_seen >= ?
    )
    SELECT
      pseudonym,
      provider,
      version,
      started_at,
      last_seen,
      active_seconds
    FROM ranked
    WHERE row_number = 1
    ORDER BY last_seen DESC
    LIMIT 200
  `).all(ACTIVE_WINDOW_SECONDS, now, activeCutoff);

  const recent = database.prepare(`
    SELECT
      i.pseudonym,
      s.provider,
      s.version,
      s.started_at,
      s.last_seen,
      s.ended_at,
      s.active_seconds + CASE
        WHEN s.ended_at IS NULL AND s.last_seen >= ?
        THEN MIN(?, MAX(0, (? - s.last_seen) / 1000.0))
        ELSE 0
      END AS active_seconds
    FROM sessions s
    JOIN installations i ON i.id_hash = s.installation_id
    ORDER BY s.last_seen DESC
    LIMIT 50
  `).all(activeCutoff, ACTIVE_WINDOW_SECONDS, now);

  return {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    activeWindowSeconds: ACTIVE_WINDOW_SECONDS,
    totals: {
      users: Number(totals.users || 0),
      sessions: Number(totals.sessions || 0),
      activeUsers: Number(totals.active_users || 0),
      activeSeconds: Math.round(Number(totals.active_seconds || 0)),
    },
    providers: providers.map(normalizeRow),
    activeUsers: active.map(normalizeRow),
    recentSessions: recent.map(normalizeRow),
  };
}

function validateEvent(body) {
  const event = String(body?.event || "");
  if (!["start", "heartbeat", "end"].includes(event)) {
    throw clientError("Invalid analytics event.");
  }
  const installationId = String(body.installationId || "");
  const sessionId = String(body.sessionId || "");
  const provider = String(body.provider || "").toLowerCase();
  const pseudonym = String(body.pseudonym || "").replace(/\s+/g, " ").trim();
  const version = String(body.version || "").slice(0, 24);

  if (!/^[A-Za-z0-9_-]{20,100}$/.test(installationId)) {
    throw clientError("Invalid anonymous installation identifier.");
  }
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(sessionId)) {
    throw clientError("Invalid anonymous session identifier.");
  }
  if (!PROVIDERS.has(provider)) {
    throw clientError("Unsupported AI provider.");
  }
  if (!/^[A-Za-z][A-Za-z0-9 -]{2,40}$/.test(pseudonym)) {
    throw clientError("Invalid anonymous display name.");
  }
  return { event, installationId, sessionId, provider, pseudonym, version };
}

function normalizeRow(row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      camelCase(key),
      typeof value === "bigint" ? Number(value) : value,
    ]),
  );
}

function camelCase(value) {
  return value.replace(/_([a-z])/g, (_, character) => character.toUpperCase());
}

async function secretValue(environmentName, filePath) {
  const fromEnvironment = String(process.env[environmentName] || "").trim();
  if (fromEnvironment) return fromEnvironment;
  try {
    const existing = String(await readFile(filePath, "utf8")).trim();
    if (existing) return existing;
  } catch {
    // Create the secret below.
  }
  const generated = crypto.randomBytes(32).toString("base64url");
  await writeFile(filePath, `${generated}\n`, { encoding: "utf8", mode: 0o600 });
  return generated;
}

function allowRequest(request) {
  const address = request.socket.remoteAddress || "unknown";
  const minute = Math.floor(Date.now() / 60_000);
  const key = `${address}:${minute}`;
  const count = (rateLimits.get(key) || 0) + 1;
  rateLimits.set(key, count);
  if (rateLimits.size > 2_000) {
    for (const item of rateLimits.keys()) {
      if (!item.endsWith(`:${minute}`)) rateLimits.delete(item);
    }
  }
  return count <= MAX_REQUESTS_PER_MINUTE;
}

async function readJson(request, maximumBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximumBytes) {
      const error = clientError("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw clientError("Request body must be valid JSON.");
  }
}

function bearerToken(request) {
  const header = String(request.headers.authorization || "");
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

function safeEqual(left, right) {
  const first = Buffer.from(String(left || ""));
  const second = Buffer.from(String(right || ""));
  return first.length === second.length && crypto.timingSafeEqual(first, second);
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function clientError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function setSecurityHeaders(response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  );
}

function asset(response, contentType, body) {
  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  response.end(body);
}

function json(response, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  response.end(body);
}

function shutdown() {
  server.close(() => {
    database.close();
    process.exit(0);
  });
}
