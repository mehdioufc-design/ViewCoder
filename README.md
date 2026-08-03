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
- Includes Active Mode for keeping the owning AI task responsive while you use another browser tab.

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

## Version

This repository begins with **ViewCoder v1.0.0**.
