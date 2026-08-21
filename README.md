# ViewCoder

> **Public Beta — v1.0.0**

ViewCoder connects supported AI chats to **Roblox Studio** so your AI can help inspect, build, edit, and verify a project through Roblox Studio's MCP tools.

Instead of constantly copying code between your browser and Studio, you describe what you want in your AI chat and ViewCoder carries supported actions to your open Roblox Studio project through a local bridge.

## What it does

- Connects supported AI chats to Roblox Studio's official MCP server.
- Works with ChatGPT, Claude, DeepSeek, Gemini, Kimi, Z.ai/GLM, Qwen, LMSYS Arena, and Meta AI.
- Runs locally on your computer with a lightweight Node.js bridge.
- Can send supported Studio commands, Luau code, attachments, and verified image uploads.
- Waits for real Studio results before reporting a task as complete.
- Includes duplicate-command protection and long-task recovery.
- Supports optional Blender workflows for users who need them.

## Easy setup

### You need

- Windows 10 or Windows 11
- Node.js 18+
- Google Chrome or Microsoft Edge
- Roblox Studio

### Install

1. Download and extract **ViewCoder v1.0.0 Public Beta**.
2. Open your project in Roblox Studio.
3. Enable **Studio as MCP server** in Roblox Studio's Assistant MCP settings.
4. Double-click `start.bat` and leave the window open.
5. Open `chrome://extensions` or `edge://extensions`.
6. Turn on **Developer mode**.
7. Click **Load unpacked** and select the `ViewCoder Extension` folder.
8. Open a supported AI website and press **Start agent** when ViewCoder connects.

That's it. Your AI chat can now use the supported ViewCoder tools with the Roblox Studio project you have open.

## Optional Blender support

Blender is **not required** for normal Roblox Studio use. If you want Blender integration, read [BLENDER-SETUP.txt](BLENDER-SETUP.txt).

## Safety & privacy

- ViewCoder's bridge listens on `127.0.0.1` by default.
- Studio actions require both the local bridge and a live Roblox Studio MCP connection.
- Play Test control and simulated player input are intentionally excluded.
- Browser attachments are kept temporarily in local memory by ViewCoder rather than uploaded to a public image host.
- Blender code is filtered to block filesystem, shell, network, and dynamic-code access.

## Versions

The first public beta is **v1.0.0**. Future versions have reserved sequence space so releases can grow naturally without reorganizing the project later.

See [VERSIONS.md](VERSIONS.md) for the version roadmap and empty future release slots, including patch releases such as `v1.0.1` and later sequences such as `v1.6.9`.

## Beta notice

ViewCoder is currently a **public beta**. Expect changes, fixes, and improvements as more people test it. If something fails, please report it through this repository so it can be improved in a future version.
