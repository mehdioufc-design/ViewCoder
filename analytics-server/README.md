# ViewCoder Anonymous Analytics

This optional service provides an owner-only dashboard for ViewCoder usage:

- users active now under generated pseudonyms;
- active agent time per AI provider;
- overall active time, sessions, and unique installations;
- recent anonymous sessions.

It never accepts or stores prompts, replies, Roblox/Blender content, browser account names, IP addresses, or real usernames. Installation identifiers are random and are HMAC-hashed before entering SQLite.

## Run locally

Node.js 22.5 or newer is required because the service uses Node's built-in SQLite module.

1. Double-click `start-analytics.bat` from the ViewCoder folder.
2. Open the dashboard URL printed in the terminal.
3. In the extension popup, enable **Anonymous usage**.

The SQLite database is created at `analytics-server/data/viewcoder-analytics.sqlite`.

## Collect from multiple people

Run this service on a public HTTPS Node host, then place its URL in every distributed `viewcoder.config.json`:

```json
{
  "analytics": {
    "enabled": true,
    "endpoint": "https://your-viewcoder-analytics.example",
    "ingestKey": "optional-shared-ingestion-key"
  }
}
```

Recommended environment variables:

- `VIEWCODER_ANALYTICS_HOST=0.0.0.0`
- `VIEWCODER_ANALYTICS_PORT` supplied by your host
- `VIEWCODER_ANALYTICS_ADMIN_KEY` kept secret from extension users
- `VIEWCODER_ANALYTICS_INGEST_KEY` matching `viewcoder.config.json`
- `VIEWCODER_ANALYTICS_DATA` pointing to persistent storage
- `VIEWCODER_ANALYTICS_HASH_SALT` kept stable and secret

The administrator key belongs only on the analytics server. Do not place it in the extension or the public repository.

## Docker deployment

The included Dockerfile makes the same dashboard deployable on any HTTPS container host. Build from the project root:

```powershell
docker build -t viewcoder-analytics .\analytics-server
docker run --name viewcoder-analytics -p 3100:3100 -v viewcoder-analytics-data:/data viewcoder-analytics
```

For a public deployment, set a strong `VIEWCODER_ANALYTICS_ADMIN_KEY`, a matching `VIEWCODER_ANALYTICS_INGEST_KEY`, and use persistent storage mounted at `/data`. Most container hosts supply `PORT` automatically; the server accepts either that variable or `VIEWCODER_ANALYTICS_PORT`.
