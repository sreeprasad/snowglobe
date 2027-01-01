# ❄️ Snowglobe — 3-Universe Self-Mutating Personal Budget Tracker

**Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas/)** · **Fly.io Sprites + Pinecone 2026-10 Documents API**

### 🌐 Live Public Demo & Video (Zero Login Required — Runs on 3 Live Fly.io Sprites)
- **Control Room PWA (Start Here):** https://control--snowglobe-base--default--sreeprasad-govindankutty.sprites.app
- **Video Walkthrough (YouTube):** https://youtu.be/OIuAGbvggUM
- **Universe 1 · Base Sprite (Light Consumer Wallet):** https://snowglobe-base-caupj.sprites.app
- **Universe 2 · Fork A (Bloomberg CFO Terminal):** https://snowglobe-fork-a-caupj.sprites.app
- **Universe 3 · Fork B (Neon Plum Kanban / Calendar / Ugly Sweater):** https://snowglobe-fork-b-caupj.sprites.app

> **What it does:** A stateful SQLite Personal Budget & Subscription Tracker that snapshots its Linux Sprite, forks into **3 live interactive `*.sprites.app` universes**, and coordinates parallel SQLite schema migrations & forced UX divergence across a **Pinecone 2026-10 Documents API Swarm Message Board** with **0 API keys on any Sprite** via Fly.io Sprites Connectors.

---

## 30-Second Judge Walkthrough
1. Open the **[Live Control Room](https://control--snowglobe-base--default--sreeprasad-govindankutty.sprites.app)** — all 3 live `*.sprites.app` universes load side-by-side (or swipe tabs on mobile).
2. Click **`⚡ KILL ALL ZOMBIES`** inside **Fork A (Bloomberg CFO Terminal)** — watch Fork A's annualized waste drop to `\$0.00` in its isolated SQLite DB while Base and Fork B remain completely untouched.
3. Click any **1-Click Judge Demo** (e.g., **📅 31-Day Billing Calendar** or **🎄 Hack-mas Ugly Sweater Roast**) and watch the **🧠 Pinecone 2026-10 Swarm Message Board** stream live `☁️` reads/writes as `fork-a` publishes its verified SQLite migration to `ns:global-board` and `fork-b` adopts it while forcing UX divergence.
4. Click **🔍 Pinecone RRF** inside any Sprite to run live BM25 + semantic hybrid search (`"AMZN*MKTP"` vs `"forgotten streaming subscriptions"`), or open **⏪ Semantic VM Checkpoint Reflog** to search and restore checkpoints by vibe or SQL table name.

---

## Why This Is Built Specifically for Fly.io Sprites + Pinecone

### 1. Fly.io Sprites Primitives (Free-Plan Safe: Strictly 3/3 Sprites)
- **Live Full-Stack `fly sprites fork` + Per-Service Public HTTPS URLs:** Clones the real OS, stateful SQLite DB, and managed `http` service (port `8080`) into independent public `*.sprites.app` URLs.
- **Zero-Secret Sprites Connectors:** Auto-discovers Fly's Pinecone Connector via `sprite-env connectors find pinecone` and calls `http://sprite.internal/v1/gateway/pinecone/<id>/indexes/snowglobe-swarm/namespaces/<ns>/documents/...` — **zero API keys ever exist on any Sprite VM**.
- **Sleep-to-Zero & Instant Wake:** All 3 Sprites auto-sleep after idle and wake automatically on HTTP traffic.

### 2. Pinecone 2026-10 Documents API (Not Single-Shot RAG!)
Uses Pinecone's **2026-10 Documents API** (`X-Pinecone-Api-Version: 2026-10`) with **BM25 `full_text_search` + hosted `llama-text-embed-v2` embeddings + server-side Reciprocal Rank Fusion (RRF)** across **5 namespaces**:
- **`ns:fork-a` & `ns:fork-b`** — Isolated per-Sprite trace slices (zero write contention).
- **`ns:global-board`** — **Shared Swarm Message Board**: `fork-a` publishes verified SQLite migrations (`savings_goals`) to `global-board`; `fork-b` reads `global-board` mid-run to adopt the working SQL fix and force cosine divergence so you always get 3 distinct living apps.
- **`ns:checkpoints`** — **Semantic `git reflog` for Living VMs**: Hybrid search over VM history by vibe or exact table name (`"savings_goals"`, `"calendar"`).
- **`ns:transactions`** — **Live Hybrid RRF Search inside all 3 Budget Apps** (exact merchant codes like `AMZN*MKTP` + natural language like `"forgotten streaming subscriptions"`).

---

## Run Locally (Zero Dependencies — Node 22 Built-In `node:sqlite`)

```bash
git clone https://github.com/sreeprasad/snowglobe.git
cd snowglobe
npm run dev
# Open http://127.0.0.1:3000
```

## Deploy Your Own 3-Sprite Fleet to Fly.io

```bash
# 1. Create the Pinecone 2026-10 Documents index (BM25 + llama-text-embed-v2)
PINECONE_API_KEY=pcsk_your_key npm run setup:pinecone

# 2. Add your Pinecone key as a Fly.io Sprites Connector (Name prefix: snowglobe-)
# 3. Deploy all 3 live Sprites + Public Control Room (0 keys on any VM!)
npm run deploy:sprites
```
