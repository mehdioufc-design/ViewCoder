import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createWorkflowEngine, VIEWCODER_TOOL_DEFINITIONS } from "../workflow-engine.mjs";

const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "viewcoder-workflow-"));
const state = new Map([["Workspace.Item", "old"]]);
const calls = [];
let flakyAttempts = 0;
let rollbackCalls = 0;
const definitions = [
  def("get_value", "roblox", true), def("check_value", "roblox", true),
  def("echo_read", "roblox", true), def("flaky_read", "roblox", true),
  def("blender/get_scene_info", "blender", true), def("set_value", "roblox", false),
  def("restore_value", "roblox", false), def("fail_action", "roblox", false),
  def("viewcoder_import_blender_scene", "viewcoder", false),
];
const engine = createWorkflowEngine({
  storageDir,
  getProjectId: async () => "place-123",
  listTools: async () => definitions,
  callTool: async (name, args, meta) => {
    calls.push({ name, args, meta });
    if (name === "get_value" || name === "check_value") return output({ path: args.path, value: state.get(args.path) });
    if (name === "echo_read") return output(args);
    if (name === "blender/get_scene_info") return output({ objects: 4, scene: "Scene" });
    if (name === "set_value") { state.set(args.path, args.value); return output({ path: args.path, value: args.value }); }
    if (name === "restore_value") { rollbackCalls += 1; state.set(args.path, args.value); return output({ restored: true }); }
    if (name === "viewcoder_import_blender_scene") return output({ imported: true, destination: args.destination });
    if (name === "flaky_read") {
      flakyAttempts += 1;
      if (flakyAttempts === 1) throw Object.assign(new Error("temporary failure"), { code: "TRANSIENT" });
      return output({ recovered: true });
    }
    if (name === "fail_action") throw Object.assign(new Error("forced failure"), { code: "FORCED" });
    throw new Error("Unexpected tool " + name);
  },
});

try {
  assert.equal(VIEWCODER_TOOL_DEFINITIONS.length, 5);
  const capabilities = parse(await engine.execute("viewcoder/get_capabilities", {}));
  assert.equal(capabilities.orchestration.maxWorkflowSteps, 100);
  assert.equal(capabilities.orchestration.maxBatchReads, 50);
  assert.deepEqual(capabilities.servers.map((item) => item.id).sort(), ["blender", "roblox", "viewcoder"]);
  assert.ok(capabilities.tools.some((tool) => tool.name === "viewcoder/run_workflow"));

  const workflow = parse(await engine.execute("viewcoder/run_workflow", {
    name: "Build and verify",
    variables: { target: "Alpha" },
    steps: [
      {
        id: "build", tool: "set_value",
        arguments: { path: "Workspace.Item", value: "\${variables.target}" },
        rollback: { tool: "restore_value", arguments: { path: "Workspace.Item", value: "old" } },
        verify: {
          tool: "check_value", arguments: { path: "Workspace.Item" },
          expect: { ref: "verification.value.value", equals: "Alpha" },
        },
      },
      { id: "read", tool: "get_value", arguments: { path: "Workspace.Item" }, save_as: "live" },
      { id: "reuse", tool: "echo_read", arguments: { value: { $ref: "variables.live.value" } } },
      { id: "skip", tool: "echo_read", when: false, arguments: { value: "never" } },
    ],
  }));
  assert.equal(workflow.state, "succeeded");
  assert.equal(workflow.completed, 3);
  assert.equal(workflow.skipped, 1);
  assert.equal(workflow.steps[0].verification.ok, true);
  assert.equal(workflow.steps[2].value.value, "Alpha");

  const retry = parse(await engine.execute("viewcoder/run_workflow", {
    steps: [{ id: "retryRead", tool: "flaky_read", retries: 2 }],
  }));
  assert.equal(retry.steps[0].attempts, 2);

  state.set("Workspace.Item", "old");
  const rollback = parse(await engine.execute("viewcoder/run_workflow", {
    steps: [
      {
        id: "change", tool: "set_value", arguments: { path: "Workspace.Item", value: "temporary" },
        rollback: { tool: "restore_value", arguments: { path: "Workspace.Item", value: "old" } },
      },
      { id: "fail", tool: "fail_action", on_error: "rollback" },
    ],
  }));
  assert.equal(rollback.state, "rolled_back");
  assert.equal(rollbackCalls, 1);
  assert.equal(state.get("Workspace.Item"), "old");

  const batch = parse(await engine.execute("viewcoder/batch_read", {
    concurrency: 2,
    calls: [
      { id: "studio", tool: "get_value", arguments: { path: "Workspace.Item" } },
      { id: "blender", tool: "blender/get_scene_info", arguments: { user_prompt: "Inspect scene" } },
    ],
  }));
  assert.deepEqual(batch.results.map((item) => item.id), ["studio", "blender"]);
  assert.equal(batch.results[1].value.objects, 4);
  const handoff = parse(await engine.execute("viewcoder/run_workflow", {
    steps: [{
      id: "handoff", tool: "viewcoder_import_blender_scene",
      arguments: { destination: "Workspace.Imported" },
    }],
  }));
  assert.equal(handoff.steps[0].value.imported, true);
  await assert.rejects(
    engine.execute("viewcoder/batch_read", { calls: [{ id: "mutation", tool: "set_value", arguments: {} }] }),
    (error) => error.code === "MUTATION_NOT_ALLOWED",
  );
  await assert.rejects(
    engine.execute("viewcoder/batch_read", { calls: [{ id: "bad", tool: "get_value", arguments: { path: "Workspace.\nItem" } }] }),
    (error) => error.code === "INVALID_PATH",
  );

  const remembered = parse(await engine.execute("viewcoder/project_context", {
    action: "remember",
    entries: [
      { id: "server", kind: "script", path: "ServerScriptService.InventoryServer", summary: "Inventory service", tags: ["inventory"], dependencies: ["ReplicatedStorage.InventoryRemote"], verified: true },
      { id: "remote", kind: "remote", path: "ReplicatedStorage.InventoryRemote", summary: "Inventory remote", verified: true },
    ],
  }));
  assert.equal(remembered.entries, 2);
  const search = parse(await engine.execute("viewcoder/project_context", { action: "search", query: "inventory server" }));
  assert.equal(search.matches[0].entry.id, "server");
  const graph = parse(await engine.execute("viewcoder/project_context", { action: "graph" }));
  assert.equal(graph.edges[0].resolved, true);
  const context = parse(await engine.execute("viewcoder/project_context", { action: "get" }));
  assert.ok(context.project.changes.length >= 2);

  const scored = parse(await engine.execute("viewcoder/score_assets", {
    max_parts: 500, require_animated: true, require_r15: true,
    assets: [
      { id: "safe", parts: 120, scripts: 0, animated: true, r15: true, verified: true, textured: true },
      { id: "unsafe", parts: 20, scripts: 2, animated: true, r15: true },
      { id: "heavy", parts: 900, scripts: 0, animated: false, r15: false },
    ],
  }));
  assert.equal(scored.ranked[0].id, "safe");
  assert.equal(scored.ranked.find((item) => item.id === "unsafe").rejected, true);
  assert.ok(calls.some((item) => item.name === "blender/get_scene_info"));
  console.log("Workflow engine tests passed.");
} finally {
  await fs.rm(storageDir, { recursive: true, force: true });
}

function def(name, server, readOnly) {
  return { name, server, serverLabel: server === "blender" ? "Blender" : "Roblox Studio", description: name, annotations: { readOnlyHint: readOnly }, inputSchema: { type: "object" } };
}
function output(value) { return { text: JSON.stringify(value), images: [] }; }
function parse(value) { return JSON.parse(value.text); }
