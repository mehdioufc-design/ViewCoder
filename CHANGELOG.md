# Changelog

## v1.0.2

- Added a native ViewCoder workflow engine for up to 100 ordered Roblox Studio and Blender actions with references, conditions, retries, timeouts, rollback steps, verification, and structured reports.
- Added `viewcoder/batch_read` for parallel read-only MCP calls and `viewcoder/project_context` for persistent per-place notes, search, verified-change history, and dependency graphs.
- Added deterministic asset scoring and capability discovery so every supported AI can choose tools with less repeated inspection.
- Changed startup and long-chat guidance to include the complete safe live catalog from Roblox Studio, Blender, ViewCoder workflows, and connected plugin MCP servers.
- Added exact-schema validation and mutation safeguards; uncertain timed-out writes are not replayed unless a workflow explicitly marks them safe to retry.
- Kept Play Test, simulated keyboard/mouse input, and screenshot/capture tools outside ViewCoder's command surface.
- Added shared workflow guidance for ChatGPT, Claude, DeepSeek, Gemini, Kimi, Z.ai/GLM, Qwen, LMSYS Arena, and Meta AI.
- Added focused workflow tests and release guards for all-server discovery, safety filters, provider coverage, and v1.0.2 packaging.

## v1.0.1

- Added opt-in anonymous active-session tracking across every supported AI, generated pseudonyms, and an owner-only SQLite dashboard for live users, total time, sessions, and provider usage. Prompts, replies, account information, and project data are never included.
- Added provider-specific Notice cards for ChatGPT, Gemini, and Kimi, plus a Beta notice for Claude, without changing ViewCoder's startup prompt or overlay positioning.
- Removed general beta-mode wording from the extension UI.
- Added persistent per-job result receipts so Studio and Blender results survive Manifest V3 service-worker restarts and transient polling failures.
- Added idempotent result recovery for `execute_luau`, Blender code, and other MCP actions without replaying successful mutations.
- Increased the live task lease grace period to tolerate browser background throttling while preserving single-chat ownership.
- Updated the bridge, extension, startup script, analytics service, and package metadata to v1.0.1.

## v1.0.0

Initial public release of ViewCoder.

- Roblox Studio MCP bridge and verified command execution
- Chrome and Microsoft Edge Manifest V3 extension
- Support for nine major AI chat providers
- Provider-aware status UI and cross-provider navigation
- Attachment relay and verified Roblox image uploads
- Active Mode and single-owner session protection
- Optional Blender MCP connection and Roblox mesh handoff
- Project memory, duplicate prevention, and long-task recovery
