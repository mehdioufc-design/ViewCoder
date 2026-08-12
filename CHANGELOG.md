# Changelog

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
