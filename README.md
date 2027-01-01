# Snowglobe

Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas/) using Fly.io Sprites and the Pinecone Documents API.


<img width="3808" height="1834" alt="Screenshot 2026-12-31 at 21 50 52" src="https://github.com/user-attachments/assets/5c038641-58e8-46f2-b35a-a59d71106aa4" />


Snowglobe is a personal budget and subscription tracker backed by SQLite that forks itself into 3 independent Fly.io Sprites. Each Sprite runs its own isolated database and public HTTPS URL, and all 3 Sprites coordinate through a shared Pinecone Swarm Message Board with no API keys stored on any VM.

## Live Demo & Video

- **Control Room (start here, no login required):** https://control--snowglobe-base--default--sreeprasad-govindankutty.sprites.app
- **Video Walkthrough:** https://youtu.be/OIuAGbvggUM
- **Base Sprite (Consumer Wallet):** https://snowglobe-base-caupj.sprites.app
- **Fork A (CFO Terminal):** https://snowglobe-fork-a-caupj.sprites.app
- **Fork B (Kanban / Billing Calendar / Ugly Sweater):** https://snowglobe-fork-b-caupj.sprites.app

## Quick Walkthrough

1. Open the [Control Room](https://control--snowglobe-base--default--sreeprasad-govindankutty.sprites.app) to view all 3 live `*.sprites.app` instances side by side (or as tabs on mobile).
2. Click **KILL ALL ZOMBIES** in Fork A to cancel idle subscriptions inside Fork A's isolated SQLite database without affecting Base or Fork B.
3. Click a preset (such as **31-Day Billing Calendar** or **Hack-mas Ugly Sweater Roast**) and watch the Pinecone Swarm Message Board at the bottom as Fork A writes its verified SQLite migration to `ns:global-board` and Fork B reads it to reuse the migration while diverging on layout.
4. Open **Pinecone RRF** inside any Sprite to compare exact merchant search (`AMZN*MKTP`) against semantic search (`forgotten streaming subscriptions`), or open **Semantic VM Checkpoint Reflog** to search and restore earlier checkpoints.

## Why This Is Built Specifically for Fly.io Sprites + Pinecone

Forking a live full-stack app together with its SQLite database into 3 independent public HTTPS environments that auto-sleep when idle and never hold API keys on disk would normally require stitching together custom microVM orchestration, copy-on-write storage, dynamic TLS routing, and an external secrets proxy. Fly.io Sprites provides all four natively, and Pinecone's Documents API lets the forked VMs coordinate directly without a separate broker or embedding pipeline.

### Fly.io Sprites (3 Sprites total)

- **Forking full-stack state:** `fly sprites fork` clones the filesystem, SQLite database, and managed `http` service (port `8080`) into independent Sprites, each exposed on its own public `*.sprites.app` HTTPS URL.
- **No secrets on disk:** Each Sprite discovers the Pinecone Sprites Connector via `sprite-env connectors find pinecone` and sends requests through `http://sprite.internal/v1/gateway/pinecone/<id>/indexes/snowglobe-swarm/...`. No Pinecone API keys are stored on any VM.
- **Idle sleep and wake:** All 3 Sprites sleep automatically when idle and wake on incoming HTTP traffic.

### Pinecone Documents API

Snowglobe uses a single managed Pinecone document index configured with both BM25 `full_text_search` (`body`) and hosted `llama-text-embed-v2` embeddings (`content`), queried with server-side Reciprocal Rank Fusion (RRF) across 5 namespaces:

- `fork-a` and `fork-b`: per-Sprite trace logs for parallel runs without write contention.
- `global-board`: shared coordination board where Fork A publishes verified SQLite migrations (`savings_goals`) and Fork B reads them to reuse the SQL fix and avoid duplicating Fork A's layout.
- `checkpoints`: indexed VM checkpoint metadata (layout, prompt, SQLite schema) used by the Semantic VM Checkpoint Reflog to find and restore earlier states.
- `transactions`: indexed budget transactions and subscriptions powering hybrid keyword and semantic search inside all 3 apps.

## Run Locally

Requires Node.js 22+ (uses built-in `node:sqlite`, no external npm dependencies).

```bash
git clone https://github.com/sreeprasad/snowglobe.git
cd snowglobe
npm run dev
# Open http://127.0.0.1:3000
```

## Deploy to Fly.io Sprites

```bash
# 1. Create the Pinecone Documents index (BM25 + llama-text-embed-v2)
PINECONE_API_KEY=pcsk_your_key npm run setup:pinecone

# 2. Add your Pinecone key as a Fly.io Sprites Connector with name prefix "snowglobe-"
# 3. Deploy all 3 Sprites and the public Control Room service
npm run deploy:sprites
```
