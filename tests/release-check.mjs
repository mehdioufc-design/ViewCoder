import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extension = path.join(root, "ViewCoder Extension");
const manifest = JSON.parse(read("ViewCoder Extension/manifest.json"));
assert(manifest.version === "1.0.1", "Manifest is not v1.0.1.");
assert(read("bridge.js").includes('const VERSION = "1.0.1"'), "Bridge version is not v1.0.1.");
assert(read("start.bat").includes("ViewCoder Studio Agent v1.0.1"), "Startup script version is not v1.0.1.");

for (const script of manifest.content_scripts || []) {
  for (const relative of [...(script.js || []), ...(script.css || [])]) {
    assert(existsSync(path.join(extension, relative)), `Manifest path is missing: ${relative}`);
  }
}
for (const relative of Object.values(manifest.icons || {})) {
  assert(existsSync(path.join(extension, relative)), `Manifest icon is missing: ${relative}`);
}

const config = read("ViewCoder Extension/core/config.js");
const configHash = crypto.createHash("sha256").update(config).digest("hex");
assert(
  configHash === "3085cf2685dc3206ab03e026e259b772169874a921a10a2e91c46d46353fea09",
  "The recovered startup prompt changed unexpectedly.",
);

const main = read("ViewCoder Extension/core/main.js");
assert(!main.includes("⚠ Issue"), "The old Issue label is still present.");
assert(!main.includes("A quick note from ViewCoder"), "The old notice prefix is still present.");
assert(read("ViewCoder Extension/providers/claude.js").includes('noticeLabel: "Beta"'), "Claude Beta notice is missing.");
for (const provider of ["gemini", "kimi"]) {
  assert(
    read(`ViewCoder Extension/providers/${provider}.js`).includes('noticeLabel: "Notice"'),
    `${provider} Notice label is missing.`,
  );
}
const chatgpt = read("ViewCoder Extension/providers/meta.js");
assert(chatgpt.includes('noticeLabel: IS_CHATGPT ? "Notice"'), "ChatGPT Notice label is missing.");
assert(chatgpt.includes("anti-image instruction"), "ChatGPT attachment notice is incomplete.");

const jsFiles = recursiveFiles(root).filter(
  (file) => /\.(?:js|mjs)$/.test(file) && !file.includes(`${path.sep}.git${path.sep}`),
);
for (const file of jsFiles) {
  const check = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  assert(check.status === 0, `JavaScript syntax check failed for ${path.relative(root, file)}:\n${check.stderr}`);
}

const historicalConfig = execFileSync(
  "git",
  ["show", "HEAD:ViewCoder Extension/core/config.js"],
  { cwd: root },
);
assert(Buffer.compare(Buffer.from(config), historicalConfig) === 0, "Startup prompt differs from the v1.0.0 release.");
console.log(`Release checks passed (${jsFiles.length} JavaScript files).`);

function read(relative) {
  return readFileSync(path.join(root, relative), "utf8");
}

function recursiveFiles(directory) {
  const result = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "data") continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...recursiveFiles(file));
    else result.push(file);
  }
  return result;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
