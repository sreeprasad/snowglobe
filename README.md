# Snowglobe

Snowglobe is a budget and subscription tracker backed by SQLite that forks itself into three live Fly.io Sprites so you can compare different versions of the same app against your real data. I built it for [Fly.io Hack-mas 2026](https://fly.io/hackmas/) using Fly.io Sprites and the Pinecone Documents API.

Live app (no login needed): https://control--snowglobe-base--default--sreeprasad-govindankutty.sprites.app  
Demo video: https://youtu.be/OIuAGbvggUM

<img width="3808" height="1834" alt="Screenshot 2026-12-31 at 21 50 52" src="https://github.com/user-attachments/assets/c20a983b-76f7-4ab1-b373-bbeb0fcaaf63" />



## The 3 live Sprites

- Base (consumer wallet): https://snowglobe-base-caupj.sprites.app
- Fork A (CFO terminal): https://snowglobe-fork-a-caupj.sprites.app
- Fork B (kanban / billing calendar / ugly sweater): https://snowglobe-fork-b-caupj.sprites.app

Open the Control Room link above to view all three side by side (or switch between them as tabs on mobile). Try clicking `KILL ALL ZOMBIES` inside Fork A to see its SQLite database drop idle subscriptions to `$0` while Base and Fork B stay untouched. Then click one of the presets (like `31-Day Billing Calendar` or `Hack-mas Ugly Sweater Roast`) to watch Fork A and Fork B coordinate through Pinecone at the bottom of the page. Inside any Sprite, you can also open the `Pinecone RRF` tab to test exact (`AMZN*MKTP`) vs semantic (`forgotten streaming subscriptions`) search, or use the checkpoint reflog tab to restore an earlier snapshot.

## Why Fly.io Sprites + Pinecone

Trying to fork a running app together with its SQLite database into separate public HTTPS URLs that sleep when idle and never keep API keys on disk is painful on normal infra. Sprites handles all of that out of the box:

- `fly sprites fork` copies the filesystem, SQLite DB, and `http` service (port 8080) onto new Sprites, each with its own `*.sprites.app` URL.
- All three Sprites talk to Pinecone through the Fly.io Sprites Connector (`http://sprite.internal/v1/gateway/pinecone/<id>/indexes/snowglobe-swarm/...`), discovered at runtime with `sprite-env connectors find pinecone`. No Pinecone key is stored on any VM.
- Sprites sleep when idle and wake on HTTP requests, and the whole setup stays within the 3-Sprite free tier.

For Pinecone, I used a single managed document index (`X-Pinecone-Api-Version: 2026-10`) with BM25 `full_text_search` on `body` and hosted `llama-text-embed-v2` embeddings on `content`, queried via server-side RRF across five namespaces:

- `fork-a` and `fork-b` for each fork's own trace logs.
- `global-board` as a shared board: Fork A writes its verified SQLite migration (`savings_goals`) there, and Fork B reads it to reuse the migration and pick a different layout instead of duplicating Fork A.
- `checkpoints` to index checkpoint metadata (layout, prompt, schema) so you can search and restore earlier VM states.
- `transactions` for hybrid keyword and semantic search inside the budget apps.

## Running locally

Needs Node.js 22+ (uses the built-in `node:sqlite` module, no `npm install` needed).

```bash
git clone https://github.com/sreeprasad/snowglobe.git
cd snowglobe
npm run dev
```

Then open `http://127.0.0.1:3000`.

## Deploying to Fly.io Sprites

```bash
# 1. Create the Pinecone document index (BM25 + llama-text-embed-v2)
PINECONE_API_KEY=pcsk_your_key npm run setup:pinecone

# 2. Add your Pinecone key as a Fly.io Sprites Connector with name prefix "snowglobe-"

# 3. Deploy Base, Fork A, Fork B, and the Control Room service
npm run deploy:sprites
```
