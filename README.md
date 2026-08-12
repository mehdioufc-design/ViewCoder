# ViewCoder

ViewCoder is a free, capable browser-to-desktop AI bridge for Roblox Studio, with optional Blender integration. It lets supported AI chats inspect, build, edit, and verify your project through local MCP tools while keeping the workflow inside the chat interface.

## Why ViewCoder

- Connects directly to Roblox Studio's official MCP server.
- Supports ChatGPT, Claude, DeepSeek, Google Gemini, Kimi, Z.ai/GLM, Qwen, LMSYS Arena, and Meta AI.
- Runs locally on your computer through a lightweight Node.js bridge.
- Shows compact, provider-styled activity updates while work is running.
- Routes verified Studio commands, Luau, attachments, and image uploads.
- Prevents duplicate command execution and waits for real results before reporting success.
- Offers optional Blender tools and a Blender-to-Roblox mesh handoff.
- Executes verified mixed Roblox/Blender workflows with up to 100 ordered actions in one request.
- Adds batch reads, persistent per-project context, dependency graphs, and deterministic asset scoring.
- Exposes every safe command advertised by the live Roblox Studio, Blender, and connected plugin MCP servers.
- Includes Active Mode for keeping the owning AI task responsive while you use another browser tab.
- Offers optional anonymous usage analytics with live users, provider playtime, overall active time, and an owner-only dashboard.

ViewCoder is designed to make serious Roblox Studio automation feel simple: describe what you want, let your chosen AI plan it, and let the local bridge carry out supported actions in the open project.

## Requirements

- Windows 10 or Windows 11
- Node.js 18 or newer
- Google Chrome or Microsoft Edge
- Roblox Studio with **Enable Studio as MCP server** turned on
- Blender and Blender MCP only if you want optional Blender workflows

## Quick setup

1. Download and extract the latest ViewCoder release.
2. In Roblox Studio, open a place and enable **Studio as MCP server** from the Assistant MCP settings.
3. Double-click `start.bat` and keep its window open.
4. Open `chrome://extensions` or `edge://extensions`.
5. Enable **Developer mode**, choose **Load unpacked**, and select the `ViewCoder Extension` folder.
6. Open a supported AI website, wait for the bridge connection, and press **Start agent**.

The same extension folder works in Chrome and Microsoft Edge.

## Optional Blender setup

Read [BLENDER-SETUP.txt](BLENDER-SETUP.txt) for the optional Blender MCP connection. Roblox Studio support works without Blender.

## Safety and privacy

- The bridge listens only on `127.0.0.1` by default.
- Project actions require the local bridge and a live Studio MCP connection.
- Play Test control and simulated player input are intentionally excluded.
- Browser attachments are kept temporarily in local memory and are not uploaded to a public image host by ViewCoder.
- Blender code is filtered to block filesystem, shell, network, and dynamic-code access.
- Anonymous analytics is off until each user enables it in the extension popup.
- Analytics uses a generated name such as `Silver Otter 4F2A`; it never collects real usernames, prompts, replies, account details, or project contents.

## Optional anonymous analytics

Double-click `start-analytics.bat` to run the included SQLite analytics service and open the private dashboard URL printed in its terminal. The dashboard shows users active now, active time by AI, overall ViewCoder time, session totals, and recent pseudonymous sessions.

For analytics across different people's installations, host `analytics-server` on a public HTTPS Node service and put that endpoint in the distributed `viewcoder.config.json`. See [analytics-server/README.md](analytics-server/README.md) for deployment and privacy details.

## Version

The current release is **ViewCoder v1.0.2**. The v1.0.0 and v1.0.1 releases remain available beside v1.0.2 on GitHub Releases.
