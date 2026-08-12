import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extension = path.join(root, "ViewCoder Extension");
const manifest = JSON.parse(read("ViewCoder Extension/manifest.json"));

assert(manifest.version === "1.0.2", "Manifest is not v1.0.2.");
assert(read("bridge.js").includes('const VERSION = "1.0.2"'), "Bridge version is not v1.0.2.");
assert(read("start.bat").includes("ViewCoder Studio Agent v1.0.2"), "Startup script version is not v1.0.2.");
assert(existsSync(path.join(root, "workflow-engine.mjs")), "Workflow engine is missing.");

for (const script of manifest.content_scripts || []) {
  for (const relative of [...(script.js || []), ...(script.css || [])]) {
    assert(existsSync(path.join(extension, relative)), `Manifest path is missing: ${relative}`);
  }
}
for (const relative of Object.values(manifest.icons || {})) {
  assert(existsSync(path.join(extension, relative)), `Manifest icon is missing: ${relative}`);
}

const bridge = read("bridge.js");
for (const required of [
  "workflow-engine.mjs",
  "advertisedNativeTools",
  "advertisedTools",
  "VIEWCODER_TOOL_DEFINITIONS",
  'n === "start_stop_play"',
  'n === "screen_capture"',
  'n.includes("screenshot")',
]) {
  assert(bridge.includes(required), `Bridge release guard is missing: ${required}`);
}

const config = read("ViewCoder Extension/core/config.js");
for (const required of [
  "viewcoder/run_workflow",
  "viewcoder/batch_read",
  "viewcoder/project_context",
  'server: "all"',
  "VERIFY BEFORE CLAIMING SUCCESS",
  "LIVE CONNECTED MCP COMMAND REFERENCE",
]) {
  assert(config.includes(required), `Shared prompt is missing: ${required}`);
}
assert(!config.includes("you are NOT told about them upfront"), "A stale Roblox-only catalog instruction remains.");

const main = read("ViewCoder Extension/core/main.js");
assert(main.includes('{ server: "all" }'), "Startup does not request the complete all-server catalog.");
assert(main.includes("ZS.toolsReminder(A.toolList)"), "Long-chat reminders do not retain the live catalog.");
assert(!main.includes("âš  Issue"), "The old Issue label is still present.");
assert(!main.includes("A quick note from ViewCoder"), "The old notice prefix is still present.");

const claude = read("ViewCoder Extension/providers/claude.js");
assert(claude.includes('noticeLabel: "Beta"'), "Claude Beta notice is missing.");
assert(claude.includes("viewcoder/run_workflow"), "Claude workflow guidance is missing.");
for (const provider of ["gemini", "kimi"]) {
  assert(
    read(`ViewCoder Extension/providers/${provider}.js`).includes('noticeLabel: "Notice"'),
    `${provider} Notice label is missing.`,
  );
}
const chatgpt = read("ViewCoder Extension/providers/meta.js");
assert(chatgpt.includes('noticeLabel: IS_CHATGPT ? "Notice"'), "ChatGPT Notice label is missing.");
assert(chatgpt.includes("anti-image instruction"), "ChatGPT attachment notice is incomplete.");

const jsFiles = recursiveFiles(root).filter((file) => /\.(?:js|mjs)$/.test(file));
for (const file of jsFiles) {
  const check = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  assert(check.status === 0, `JavaScript syntax check failed for ${path.relative(root, file)}:\n${check.stderr}`);
}

console.log(`Release checks passed (${jsFiles.length} JavaScript files).`);

function read(relative) {
  return readFileSync(path.join(root, relative), "utf8");
}

function recursiveFiles(directory) {
  const result = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (
      entry.name === ".git" ||
      entry.name === "data" ||
      entry.name === ".viewcoder" ||
      entry.name.startsWith(".codex-")
    ) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...recursiveFiles(file));
    else result.push(file);
  }
  return result;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}