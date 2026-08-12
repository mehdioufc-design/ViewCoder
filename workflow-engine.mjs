import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const MAX_WORKFLOW_STEPS = 100;
const MAX_BATCH_CALLS = 50;
const MAX_RETRIES = 3;
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 180_000;
const MAX_CONTEXT_ENTRIES = 2_000;

const READ_ONLY_NAME = /(?:^|\/)(?:get|list|search|inspect|read|find|query|check|status|poll|wait|grep|preview|capture|analy[sz]e|diagnose|validate|verify)(?:_|$)/i;
const MUTATION_NAME = /(?:^|\/)(?:set|create|insert|upload|delete|remove|destroy|edit|write|execute|generate|import|start|stop|move|rename|update|apply|run)(?:_|$)/i;
const PATH_KEY = /(?:^|_)(?:path|script_path|instance_path|parent_path|target_path)$/i;

export const VIEWCODER_TOOL_DEFINITIONS = Object.freeze([
  {
    name: "viewcoder/get_capabilities",
    server: "viewcoder",
    serverLabel: "ViewCoder",
    description:
      "Return the complete live MCP command catalog and ViewCoder orchestration limits. Use this when choosing between Roblox Studio, Blender, or another connected command.",
    inputSchema: {
      type: "object",
      properties: {
        server: {
          type: "string",
          description: "Optional server id to filter. Omit for every connected server.",
        },
        include_schemas: {
          type: "boolean",
          description: "Include full JSON input schemas. Defaults to true.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "viewcoder/run_workflow",
    server: "viewcoder",
    serverLabel: "ViewCoder",
    description:
      "Run up to 100 MCP actions as one observable workflow with variables, conditions, bounded retries, explicit rollback actions, verification, timeouts, and a structured final report. Native MCP schemas remain authoritative.",
    inputSchema: {
      type: "object",
      required: ["steps"],
      properties: {
        name: { type: "string", maxLength: 120 },
        project_id: {
          type: "string",
          description: "Optional stable project id. Normally ViewCoder derives it from the connected project.",
        },
        variables: { type: "object", additionalProperties: true },
        stop_on_error: { type: "boolean", default: true },
        steps: {
          type: "array",
          minItems: 1,
          maxItems: MAX_WORKFLOW_STEPS,
          items: {
            type: "object",
            required: ["id", "tool"],
            properties: {
              id: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" },
              tool: { type: "string" },
              arguments: { type: "object", additionalProperties: true },
              save_as: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_.-]{0,95}$" },
              when: { description: "Boolean or a condition object using ref/equals/not_equals/exists/truthy." },
              retries: { type: "integer", minimum: 0, maximum: MAX_RETRIES },
              timeout_ms: { type: "integer", minimum: 1_000, maximum: MAX_TIMEOUT_MS },
              safe_to_retry: {
                type: "boolean",
                description: "Required to retry a mutation after an uncertain timeout.",
              },
              on_error: { type: "string", enum: ["stop", "continue", "rollback"] },
              rollback: {
                type: "object",
                required: ["tool"],
                properties: {
                  tool: { type: "string" },
                  arguments: { type: "object", additionalProperties: true },
                },
              },
              verify: {
                type: "object",
                required: ["tool"],
                properties: {
                  tool: { type: "string" },
                  arguments: { type: "object", additionalProperties: true },
                  expect: { description: "Condition evaluated against verification.value." },
                  timeout_ms: { type: "integer", minimum: 1_000, maximum: MAX_TIMEOUT_MS },
                },
              },
            },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "viewcoder/batch_read",
    server: "viewcoder",
    serverLabel: "ViewCoder",
    description:
      "Run up to 50 independently read-only MCP calls concurrently and return every result in input order. Mutating or ambiguous commands are rejected; use run_workflow for changes.",
    inputSchema: {
      type: "object",
      required: ["calls"],
      properties: {
        concurrency: { type: "integer", minimum: 1, maximum: 10, default: 4 },
        calls: {
          type: "array",
          minItems: 1,
          maxItems: MAX_BATCH_CALLS,
          items: {
            type: "object",
            required: ["id", "tool"],
            properties: {
              id: { type: "string" },
              tool: { type: "string" },
              arguments: { type: "object", additionalProperties: true },
              timeout_ms: { type: "integer", minimum: 1_000, maximum: MAX_TIMEOUT_MS },
            },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "viewcoder/project_context",
    server: "viewcoder",
    serverLabel: "ViewCoder",
    description:
      "Read or update ViewCoder's local, machine-readable project index. It stores only supplied or workflow-verified facts and supports lexical search plus dependency graphs without replacing the live project as source of truth.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["status", "get", "remember", "search", "graph", "clear"] },
        project_id: { type: "string" },
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        confirm: { type: "boolean" },
        entries: {
          type: "array",
          maxItems: 200,
          items: {
            type: "object",
            required: ["summary"],
            properties: {
              id: { type: "string" },
              kind: { type: "string" },
              path: { type: "string" },
              summary: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
              dependencies: { type: "array", items: { type: "string" } },
              verified: { type: "boolean" },
              source: { type: "string" },
            },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "viewcoder/score_assets",
    server: "viewcoder",
    serverLabel: "ViewCoder",
    description:
      "Deterministically rank supplied asset candidates using explicit quality, safety, compatibility, complexity, and recency metadata. This does not download or execute assets.",
    inputSchema: {
      type: "object",
      required: ["assets"],
      properties: {
        max_parts: { type: "integer", minimum: 1 },
        require_animated: { type: "boolean" },
        require_r15: { type: "boolean" },
        reject_scripts: { type: "boolean", default: true },
        assets: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          items: {
            type: "object",
            required: ["id"],
            additionalProperties: true,
          },
        },
      },
      additionalProperties: false,
    },
  },
]);

function publicTool(tool, includeSchemas = true) {
  return {
    name: String(tool?.name || ""),
    server: String(tool?.server || "unknown"),
    serverLabel: String(tool?.serverLabel || tool?.server || "Unknown"),
    description: String(tool?.description || ""),
    ...(includeSchemas ? { inputSchema: tool?.inputSchema || { type: "object" } } : {}),
  };
}

function errorWithCode(code, message, details = undefined) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  return error;
}

function clampInteger(value, fallback, minimum, maximum) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(minimum, Math.min(maximum, Math.trunc(number)));
}

function safeProjectKey(projectId) {
  const raw = String(projectId || "local-project").trim() || "local-project";
  const slug = raw.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "project";
  const digest = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 12);
  return `${slug}-${digest}`;
}

function normalizeResult(result) {
  if (result && typeof result === "object" && !Array.isArray(result)) {
    const text = typeof result.text === "string" ? result.text : JSON.stringify(result);
    return { ...result, text, images: Array.isArray(result.images) ? result.images : [] };
  }
  return { text: typeof result === "string" ? result : JSON.stringify(result ?? null), images: [] };
}

function resultValue(result) {
  const normalized = normalizeResult(result);
  const trimmed = normalized.text.trim();
  if (trimmed) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // Tool text is often intentionally human-readable.
    }
  }
  return normalized.text;
}

function getReference(root, reference) {
  const parts = String(reference || "").split(".").filter(Boolean);
  let value = root;
  for (const part of parts) {
    if (value == null || (typeof value !== "object" && !Array.isArray(value))) return undefined;
    value = value[part];
  }
  return value;
}

function resolveValue(value, scope) {
  if (Array.isArray(value)) return value.map((item) => resolveValue(item, scope));
  if (value && typeof value === "object") {
    if (Object.keys(value).length === 1 && typeof value.$ref === "string") {
      const resolved = getReference(scope, value.$ref);
      if (resolved === undefined) {
        throw errorWithCode("UNRESOLVED_REFERENCE", `Workflow reference "${value.$ref}" does not exist.`);
      }
      return resolved;
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveValue(item, scope)]));
  }
  if (typeof value === "string") {
    return value.replace(/\$\{([^}]+)\}/g, (_match, reference) => {
      const resolved = getReference(scope, reference.trim());
      if (resolved === undefined) {
        throw errorWithCode("UNRESOLVED_REFERENCE", `Workflow reference "${reference.trim()}" does not exist.`);
      }
      return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
    });
  }
  return value;
}

function conditionMatches(condition, scope) {
  if (condition == null) return true;
  if (typeof condition === "boolean") return condition;
  if (typeof condition !== "object" || Array.isArray(condition)) {
    throw errorWithCode("INVALID_CONDITION", "A workflow condition must be a boolean or condition object.");
  }
  const value = condition.ref ? getReference(scope, condition.ref) : condition.value;
  if (Object.hasOwn(condition, "exists")) return condition.exists ? value !== undefined : value === undefined;
  if (Object.hasOwn(condition, "equals")) return JSON.stringify(value) === JSON.stringify(resolveValue(condition.equals, scope));
  if (Object.hasOwn(condition, "not_equals")) return JSON.stringify(value) !== JSON.stringify(resolveValue(condition.not_equals, scope));
  if (Object.hasOwn(condition, "truthy")) return condition.truthy ? Boolean(value) : !value;
  return Boolean(value);
}

function validatePathValues(value, key = "arguments") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => validatePathValues(item, `${key}[${index}]`));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [childKey, childValue] of Object.entries(value)) {
    if (PATH_KEY.test(childKey) && typeof childValue === "string") {
      if (!childValue.trim() || /[\u0000-\u001f\u007f]/.test(childValue)) {
        throw errorWithCode("INVALID_PATH", `${key}.${childKey} must be one non-empty path without control characters.`);
      }
    }
    validatePathValues(childValue, `${key}.${childKey}`);
  }
}

function isReadOnlyTool(tool) {
  if (tool?.annotations?.readOnlyHint === true) return true;
  const name = String(tool?.name || "");
  if (MUTATION_NAME.test(name)) return false;
  return READ_ONLY_NAME.test(name);
}

async function withTimeout(promise, timeoutMs, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(errorWithCode("UNCERTAIN_TIMEOUT", `${label} did not return within ${timeoutMs} ms; its final external state is unknown.`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

export function createWorkflowEngine(options = {}) {
  if (typeof options.listTools !== "function" || typeof options.callTool !== "function") {
    throw new TypeError("ViewCoder workflow engine requires listTools and callTool callbacks.");
  }
  const storageRoot = path.resolve(options.storageDir || path.join(process.cwd(), ".viewcoder", "projects"));

  async function currentProjectId(explicit) {
    if (String(explicit || "").trim()) return String(explicit).trim();
    const derived = typeof options.getProjectId === "function" ? await options.getProjectId() : "local-project";
    return String(derived || "local-project").trim() || "local-project";
  }

  async function readStore(projectId) {
    const id = await currentProjectId(projectId);
    const file = path.join(storageRoot, `${safeProjectKey(id)}.json`);
    try {
      const parsed = JSON.parse(await fs.readFile(file, "utf8"));
      return { file, data: { version: 1, projectId: id, entries: [], changes: [], ...parsed, projectId: id } };
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      return { file, data: { version: 1, projectId: id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), entries: [], changes: [] } };
    }
  }

  async function writeStore(file, data) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const output = { ...data, updatedAt: new Date().toISOString() };
    await fs.writeFile(file, `${JSON.stringify(output, null, 2)}\n`, "utf8");
    return output;
  }

  async function appendVerifiedChange(projectId, change) {
    const { file, data } = await readStore(projectId);
    data.changes.push({ id: crypto.randomUUID(), verified: true, at: new Date().toISOString(), ...change });
    if (data.changes.length > 500) data.changes = data.changes.slice(-500);
    await writeStore(file, data);
  }

  async function capabilities(args) {
    const includeSchemas = args.include_schemas !== false;
    const requestedServer = String(args.server || "").trim();
    const tools = [...(await options.listTools()), ...VIEWCODER_TOOL_DEFINITIONS]
      .filter((tool) => !requestedServer || String(tool.server) === requestedServer)
      .map((tool) => publicTool(tool, includeSchemas));
    const servers = [...new Map(tools.map((tool) => [tool.server, tool.serverLabel])).entries()].map(([id, label]) => ({ id, label, tools: tools.filter((tool) => tool.server === id).length }));
    return {
      text: JSON.stringify({
        ok: true,
        live: true,
        servers,
        tools,
        orchestration: {
          maxWorkflowSteps: MAX_WORKFLOW_STEPS,
          maxBatchReads: MAX_BATCH_CALLS,
          retries: `0-${MAX_RETRIES}`,
          supports: ["variables", "conditions", "timeouts", "explicit rollback", "verification", "structured reports", "local project context"],
          nativeDependent: ["AST-aware edits", "simulation", "performance analysis", "asset insertion", "audio operations", "viewport capture"],
        },
      }),
      images: [],
    };
  }

  async function batchRead(args) {
    const calls = Array.isArray(args.calls) ? args.calls : [];
    if (!calls.length || calls.length > MAX_BATCH_CALLS) throw errorWithCode("INVALID_BATCH", `batch_read requires 1-${MAX_BATCH_CALLS} calls.`);
    const tools = await options.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const ids = new Set();
    for (const call of calls) {
      if (!call?.id || ids.has(call.id)) throw errorWithCode("INVALID_BATCH", "Every batch call needs a unique non-empty id.");
      ids.add(call.id);
      const definition = byName.get(call.tool);
      if (!definition) throw errorWithCode("UNKNOWN_TOOL", `Unknown live MCP command "${call.tool}".`);
      if (!isReadOnlyTool(definition)) throw errorWithCode("MUTATION_NOT_ALLOWED", `"${call.tool}" is not confidently read-only. Use viewcoder/run_workflow instead.`);
      validatePathValues(call.arguments || {});
    }
    const results = await runPool(calls, clampInteger(args.concurrency, 4, 1, 10), async (call) => {
      const started = Date.now();
      try {
        const output = await withTimeout(options.callTool(call.tool, call.arguments || {}, { source: "batch_read", readOnly: true }), clampInteger(call.timeout_ms, DEFAULT_TIMEOUT_MS, 1_000, MAX_TIMEOUT_MS), call.tool);
        const normalized = normalizeResult(output);
        return { id: call.id, tool: call.tool, ok: true, durationMs: Date.now() - started, value: resultValue(normalized), result: normalized };
      } catch (error) {
        return { id: call.id, tool: call.tool, ok: false, durationMs: Date.now() - started, code: error?.code || "TOOL_ERROR", error: error?.message || String(error) };
      }
    });
    return { text: JSON.stringify({ ok: results.every((item) => item.ok), results }), images: [] };
  }

  async function runWorkflow(args) {
    const steps = Array.isArray(args.steps) ? args.steps : [];
    if (!steps.length || steps.length > MAX_WORKFLOW_STEPS) throw errorWithCode("INVALID_WORKFLOW", `run_workflow requires 1-${MAX_WORKFLOW_STEPS} steps.`);
    const tools = await options.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const ids = new Set();
    for (const step of steps) {
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(String(step?.id || "")) || ids.has(step.id)) throw errorWithCode("INVALID_WORKFLOW", "Every workflow step needs a unique id beginning with a letter.");
      ids.add(step.id);
      if (!byName.has(step.tool) || String(step.tool).startsWith("viewcoder/")) throw errorWithCode("UNKNOWN_TOOL", `Workflow step "${step.id}" references unavailable native command "${step.tool}".`);
      if (step.rollback && (!byName.has(step.rollback.tool) || String(step.rollback.tool).startsWith("viewcoder/"))) throw errorWithCode("UNKNOWN_TOOL", `Rollback for "${step.id}" references unavailable native command "${step.rollback.tool}".`);
      if (step.verify && (!byName.has(step.verify.tool) || String(step.verify.tool).startsWith("viewcoder/"))) throw errorWithCode("UNKNOWN_TOOL", `Verification for "${step.id}" references unavailable native command "${step.verify.tool}".`);
    }

    const workflowId = crypto.randomUUID();
    const projectId = await currentProjectId(args.project_id);
    const scope = { variables: args.variables && typeof args.variables === "object" ? structuredClone(args.variables) : {}, steps: {}, workflow: { id: workflowId, name: String(args.name || "Workflow") } };
    const report = { workflowId, name: scope.workflow.name, projectId, startedAt: new Date().toISOString(), state: "running", completed: 0, skipped: 0, failed: 0, rolledBack: 0, steps: [], rollbacks: [] };
    const rollbackStack = [];
    const stopOnError = args.stop_on_error !== false;

    const runNative = async (tool, rawArguments, timeoutMs, meta) => {
      const resolvedArguments = resolveValue(rawArguments || {}, scope);
      validatePathValues(resolvedArguments);
      return withTimeout(options.callTool(tool, resolvedArguments, { workflowId, ...meta }), timeoutMs, tool);
    };

    let fatalError = null;
    for (const step of steps) {
      if (!conditionMatches(step.when, scope)) {
        report.skipped += 1;
        report.steps.push({ id: step.id, tool: step.tool, state: "skipped", reason: "condition_false" });
        continue;
      }
      const definition = byName.get(step.tool);
      const readOnly = isReadOnlyTool(definition);
      const maxAttempts = clampInteger(step.retries, 0, 0, MAX_RETRIES) + 1;
      const timeoutMs = clampInteger(step.timeout_ms, DEFAULT_TIMEOUT_MS, 1_000, MAX_TIMEOUT_MS);
      const stepReport = { id: step.id, tool: step.tool, state: "running", attempts: 0, readOnly, startedAt: new Date().toISOString() };
      report.steps.push(stepReport);
      let output;
      let failure;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        stepReport.attempts = attempt;
        try {
          output = normalizeResult(await runNative(step.tool, step.arguments, timeoutMs, { stepId: step.id, attempt, readOnly }));
          failure = null;
          break;
        } catch (error) {
          failure = error;
          const uncertainMutation = !readOnly && error?.code === "UNCERTAIN_TIMEOUT" && step.safe_to_retry !== true;
          if (uncertainMutation || attempt >= maxAttempts) break;
        }
      }

      if (!failure && step.verify) {
        try {
          const verification = normalizeResult(await runNative(step.verify.tool, step.verify.arguments, clampInteger(step.verify.timeout_ms, DEFAULT_TIMEOUT_MS, 1_000, MAX_TIMEOUT_MS), { stepId: step.id, verification: true, readOnly: true }));
          const verificationValue = resultValue(verification);
          const verificationScope = { ...scope, result: resultValue(output), verification: { value: verificationValue, result: verification } };
          if (step.verify.expect != null && !conditionMatches(step.verify.expect, verificationScope)) throw errorWithCode("VERIFICATION_FAILED", `Verification for workflow step "${step.id}" did not match its expected condition.`);
          stepReport.verification = { ok: true, tool: step.verify.tool, value: verificationValue };
        } catch (error) {
          failure = error;
          stepReport.verification = { ok: false, tool: step.verify.tool, code: error?.code || "VERIFICATION_ERROR", error: error?.message || String(error) };
        }
      }

      if (!failure) {
        const value = resultValue(output);
        stepReport.state = "succeeded";
        stepReport.completedAt = new Date().toISOString();
        stepReport.value = value;
        scope.steps[step.id] = { ok: true, value, result: output };
        if (step.save_as) scope.variables[step.save_as] = value;
        report.completed += 1;
        if (step.rollback) rollbackStack.push({ stepId: step.id, ...step.rollback });
        if (!readOnly) await appendVerifiedChange(projectId, { workflowId, stepId: step.id, tool: step.tool, summary: `Verified workflow mutation completed with ${step.tool}.` });
        continue;
      }

      stepReport.state = "failed";
      stepReport.completedAt = new Date().toISOString();
      stepReport.code = failure?.code || "TOOL_ERROR";
      stepReport.error = failure?.message || String(failure);
      scope.steps[step.id] = { ok: false, code: stepReport.code, error: stepReport.error };
      report.failed += 1;
      const policy = step.on_error || (stopOnError ? "stop" : "continue");
      if (policy === "continue") continue;
      fatalError = failure;
      if (policy === "rollback") {
        for (const rollback of rollbackStack.reverse()) {
          const item = { stepId: rollback.stepId, tool: rollback.tool, state: "running" };
          report.rollbacks.push(item);
          try {
            const rollbackResult = normalizeResult(await runNative(rollback.tool, rollback.arguments, DEFAULT_TIMEOUT_MS, { rollbackFor: rollback.stepId, readOnly: false }));
            item.state = "succeeded";
            item.value = resultValue(rollbackResult);
            report.rolledBack += 1;
          } catch (error) {
            item.state = "failed";
            item.code = error?.code || "ROLLBACK_ERROR";
            item.error = error?.message || String(error);
          }
        }
      }
      break;
    }

    report.state = fatalError ? (report.rollbacks.some((item) => item.state === "failed") ? "rollback_failed" : report.rollbacks.length ? "rolled_back" : "failed") : report.failed ? "completed_with_errors" : "succeeded";
    report.completedAt = new Date().toISOString();
    report.variables = scope.variables;
    report.summary = `${report.completed} succeeded, ${report.skipped} skipped, ${report.failed} failed${report.rollbacks.length ? `, ${report.rolledBack}/${report.rollbacks.length} rollbacks succeeded` : ""}.`;
    return { text: JSON.stringify(report), images: [] };
  }

  async function projectContext(args) {
    const { file, data } = await readStore(args.project_id);
    const action = String(args.action || "status");
    if (action === "status") return { text: JSON.stringify({ ok: true, projectId: data.projectId, entries: data.entries.length, verifiedChanges: data.changes.length, updatedAt: data.updatedAt || data.createdAt }), images: [] };
    if (action === "get") return { text: JSON.stringify({ ok: true, project: data }), images: [] };
    if (action === "remember") {
      const entries = Array.isArray(args.entries) ? args.entries : [];
      if (!entries.length) throw errorWithCode("INVALID_CONTEXT", "remember requires at least one context entry.");
      for (const raw of entries) {
        const summary = String(raw.summary || "").trim();
        if (!summary) throw errorWithCode("INVALID_CONTEXT", "Every context entry requires a summary.");
        if (raw.path) validatePathValues({ path: raw.path });
        const id = String(raw.id || crypto.randomUUID());
        const entry = { id, kind: String(raw.kind || "fact"), path: String(raw.path || ""), summary: summary.slice(0, 2_000), tags: Array.isArray(raw.tags) ? raw.tags.map(String).slice(0, 30) : [], dependencies: Array.isArray(raw.dependencies) ? raw.dependencies.map(String).slice(0, 100) : [], verified: raw.verified === true, source: String(raw.source || "AI-provided"), updatedAt: new Date().toISOString() };
        const index = data.entries.findIndex((item) => item.id === id || (entry.path && item.path === entry.path && item.kind === entry.kind));
        if (index >= 0) data.entries[index] = entry;
        else data.entries.push(entry);
      }
      if (data.entries.length > MAX_CONTEXT_ENTRIES) data.entries = data.entries.slice(-MAX_CONTEXT_ENTRIES);
      const output = await writeStore(file, data);
      return { text: JSON.stringify({ ok: true, projectId: output.projectId, entries: output.entries.length }), images: [] };
    }
    if (action === "search") {
      const terms = String(args.query || "").toLowerCase().split(/[^a-z0-9_./-]+/).filter(Boolean);
      if (!terms.length) throw errorWithCode("INVALID_CONTEXT", "search requires a non-empty query.");
      const matches = data.entries.map((entry) => {
        const haystack = `${entry.path} ${entry.kind} ${entry.summary} ${(entry.tags || []).join(" ")}`.toLowerCase();
        const score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
        return { score, entry };
      }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || String(b.entry.updatedAt).localeCompare(String(a.entry.updatedAt))).slice(0, clampInteger(args.limit, 25, 1, 100));
      return { text: JSON.stringify({ ok: true, projectId: data.projectId, mode: "lexical", query: args.query, matches }), images: [] };
    }
    if (action === "graph") {
      const nodes = data.entries.map((entry) => ({ id: entry.id, path: entry.path, kind: entry.kind, summary: entry.summary, verified: entry.verified }));
      const known = new Set(nodes.flatMap((node) => [node.id, node.path]).filter(Boolean));
      const edges = data.entries.flatMap((entry) => (entry.dependencies || []).map((target) => ({ from: entry.path || entry.id, to: target, resolved: known.has(target) })));
      return { text: JSON.stringify({ ok: true, projectId: data.projectId, nodes, edges }), images: [] };
    }
    if (action === "clear") {
      if (args.confirm !== true) throw errorWithCode("CONFIRMATION_REQUIRED", "Clearing project context requires confirm: true.");
      data.entries = [];
      data.changes = [];
      await writeStore(file, data);
      return { text: JSON.stringify({ ok: true, projectId: data.projectId, cleared: true }), images: [] };
    }
    throw errorWithCode("INVALID_CONTEXT", `Unknown project_context action "${action}".`);
  }

  async function scoreAssets(args) {
    const maxParts = Number.isFinite(Number(args.max_parts)) ? Number(args.max_parts) : Infinity;
    const rejectScripts = args.reject_scripts !== false;
    const ranked = (Array.isArray(args.assets) ? args.assets : []).map((asset) => {
      const reasons = [];
      let score = 50;
      const parts = Number(asset.parts ?? asset.part_count);
      const scripts = Number(asset.scripts ?? asset.script_count ?? 0);
      if (Number.isFinite(parts)) {
        if (parts <= maxParts) { score += 12; reasons.push("within part budget"); }
        else { score -= 35; reasons.push("over part budget"); }
      }
      if (scripts > 0) { score -= rejectScripts ? 100 : 25; reasons.push(`${scripts} embedded script(s)`); }
      if (asset.animated === true) { score += 10; reasons.push("animated"); }
      if (args.require_animated && asset.animated !== true) { score -= 40; reasons.push("animation required but absent"); }
      if (asset.r15 === true || String(asset.rig || "").toUpperCase() === "R15") { score += 8; reasons.push("R15 compatible"); }
      if (args.require_r15 && asset.r15 !== true && String(asset.rig || "").toUpperCase() !== "R15") { score -= 40; reasons.push("R15 required but unconfirmed"); }
      if (asset.verified === true || asset.trusted === true) { score += 12; reasons.push("trusted metadata"); }
      if (asset.textured === true) { score += 5; reasons.push("textured"); }
      if (asset.recent === true) { score += 3; reasons.push("recent"); }
      return { id: asset.id, name: asset.name || "", score: Math.max(0, Math.min(100, score)), rejected: rejectScripts && scripts > 0, reasons, metadata: asset };
    }).sort((a, b) => Number(a.rejected) - Number(b.rejected) || b.score - a.score);
    return { text: JSON.stringify({ ok: true, method: "deterministic-metadata", ranked }), images: [] };
  }

  return {
    definitions: VIEWCODER_TOOL_DEFINITIONS,
    isReadOnlyTool,
    async execute(name, args = {}) {
      if (name === "viewcoder/get_capabilities") return capabilities(args);
      if (name === "viewcoder/run_workflow") return runWorkflow(args);
      if (name === "viewcoder/batch_read") return batchRead(args);
      if (name === "viewcoder/project_context") return projectContext(args);
      if (name === "viewcoder/score_assets") return scoreAssets(args);
      throw errorWithCode("UNKNOWN_VIEWCODER_TOOL", `Unknown ViewCoder command "${name}".`);
    },
  };
}
