# srca-live-bridge

Tiny Express server that brokers live-call messages between
`translate.nubd.ai/console.html` (dispatcher) and
`translate.nubd.ai/caller.html` (caller).

Runs on Railway as a single persistent Node process. State (message store)
lives in memory in this one process, which works because Railway doesn't
multiplex requests across instances the way Vercel serverless does.

## Endpoints

- `POST /api/live-send` — both caller and dispatcher post here
- `GET  /api/live-poll?code=XXX&since=ts` — polled every ~1s by both sides
- `GET  /` — healthcheck (returns activeCalls + uptime)

## Deploy on Railway

1. Create a new GitHub repo with these three files.
2. Railway → New Project → Deploy from GitHub → pick this repo.
3. Railway auto-detects Node, installs deps, runs `npm start`.
4. Click **Generate Domain** in Railway → copy the public URL.
5. In `console.html` and `caller.html`, point fetch calls at that URL.

## Local dev

```bash
npm install
npm start
# Service listens on :3000
```
