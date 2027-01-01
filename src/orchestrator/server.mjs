import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { loadLocalEnv } from '../lib/env.mjs';
import { runParallelSwarmMutation } from '../lib/mutator.mjs';
import { PineconeSwarmClient } from '../lib/pinecone.mjs';
import { SpriteEngine } from '../lib/sprites.mjs';

loadLocalEnv();

const ROOT_DIR = path.resolve(new URL('../../', import.meta.url).pathname);
const PORT = Number(process.env.PORT || 3000);
const INDEX_HTML_PATH = path.join(ROOT_DIR, 'src/orchestrator/public/index.html');
const MANIFEST_PATH = path.join(ROOT_DIR, 'src/orchestrator/public/manifest.webmanifest');

const pinecone = new PineconeSwarmClient({ dataDir: path.join(ROOT_DIR, 'data') });
const sprites = new SpriteEngine({ dataDir: path.join(ROOT_DIR, 'data') });

const sseClients = new Set();
let lastRunSummary = null;
let isMutating = false;

function broadcast(eventName, payload) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

pinecone.onEvent((evt) => {
  broadcast('pinecone', evt);
});

async function indexCheckpointInPinecone(ckpt) {
  const schemaText = Object.entries(ckpt.schema || {})
    .map(([t, cols]) => `${t}(${cols.join(',')})`)
    .join(' ');
  await pinecone.upsertDocuments('checkpoints', [{
    _id: `ckpt_${ckpt.id}`,
    body: `${ckpt.id} ${ckpt.layout} ${ckpt.variantLabel} ${ckpt.comment} ${ckpt.prompt} ${schemaText}`,
    content: `Checkpoint ${ckpt.id}: ${ckpt.variantLabel} using layout ${ckpt.layout}. ${ckpt.comment}. Prompt: ${ckpt.prompt}. Tables: ${schemaText}`,
    checkpoint_id: ckpt.id,
    layout: ckpt.layout,
    variant_label: ckpt.variantLabel,
    created_at: ckpt.createdAt
  }], {
    sprite: 'base',
    summary: `base → [ns:checkpoints] indexed ${ckpt.id} (${ckpt.layout}) for Semantic VM Reflog`
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2_000_000) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (req.method === 'GET' && url.pathname === '/manifest.webmanifest') {
      const manifest = fs.readFileSync(MANIFEST_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
      return res.end(manifest);
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, { ok: true, mode: sprites.mode });
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*'
      });
      res.write(`event: hello\ndata: ${JSON.stringify({ connected: true })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/status') {
      return sendJson(res, 200, {
        sprites: sprites.getStatus(),
        pinecone: {
          connection: pinecone.getConnectionInfo(),
          namespaces: pinecone.getNamespaceStats(),
          recentEvents: pinecone.getRecentEvents(35)
        },
        lastRun: lastRunSummary,
        isMutating
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/checkpoint') {
      const body = await readJsonBody(req);
      const ckpt = await sprites.checkpoint(body.comment || 'Manual Snowglobe checkpoint');
      await indexCheckpointInPinecone(ckpt);
      broadcast('status', sprites.getStatus());
      return sendJson(res, 200, { ok: true, checkpoint: ckpt });
    }

    if (req.method === 'POST' && url.pathname === '/api/fork-mutate') {
      if (isMutating) {
        return sendJson(res, 409, { error: 'A multiverse fork is already in progress.' });
      }
      const body = await readJsonBody(req);
      const prompt = String(body.prompt || '').trim();
      if (!prompt) return sendJson(res, 400, { error: 'Prompt is required.' });

      isMutating = true;
      broadcast('mutating', { isMutating: true, prompt });

      try {
        const ckpt = await sprites.checkpoint(`Pre-fork snapshot: ${prompt.slice(0, 48)}`, { prompt });
        await indexCheckpointInPinecone(ckpt);

        const runId = `run_${Date.now().toString(36)}`;
        const result = await runParallelSwarmMutation({
          prompt,
          runId,
          checkpointId: ckpt.id,
          spriteEngine: sprites,
          pinecone
        });

        lastRunSummary = {
          prompt,
          ...result,
          finishedAt: new Date().toISOString()
        };

        broadcast('status', sprites.getStatus());
        broadcast('run_complete', lastRunSummary);
        return sendJson(res, 200, { ok: true, run: lastRunSummary, status: sprites.getStatus() });
      } finally {
        isMutating = false;
        broadcast('mutating', { isMutating: false });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/promote') {
      const body = await readJsonBody(req);
      const winnerSlot = body.winnerSlot;
      const result = await sprites.promoteFork(winnerSlot);

      // Record positive taste vector in Pinecone `global-board` so future forks learn your preferences!
      const winnerLayout =
        winnerSlot === 'fork-a'
          ? lastRunSummary?.divergence?.forkALayout || 'cfo-audit'
          : lastRunSummary?.divergence?.forkBLayout || 'kanban-triage';

      await pinecone.upsertDocuments('global-board', [{
        _id: `taste_${Date.now().toString(36)}`,
        body: `user_promoted winner:${winnerSlot} layout:${winnerLayout} prompt:${lastRunSummary?.prompt || ''}`,
        content: `User promoted ${winnerSlot} with layout ${winnerLayout} as preferred budget universe for "${lastRunSummary?.prompt || 'personal budget'}".`,
        kind: 'taste_preference',
        winner: winnerSlot,
        layout: winnerLayout
      }], {
        sprite: winnerSlot,
        summary: `${winnerSlot} → [ns:global-board] saved positive taste preference (${winnerLayout})`
      });

      const latestCkpt = sprites.listCheckpoints()[0];
      if (latestCkpt) await indexCheckpointInPinecone(latestCkpt);

      broadcast('status', sprites.getStatus());
      return sendJson(res, 200, { ok: true, promoted: result, status: sprites.getStatus() });
    }

    if (req.method === 'POST' && url.pathname === '/api/restore') {
      const body = await readJsonBody(req);
      const checkpointId = String(body.checkpointId || '').trim();
      if (!checkpointId) return sendJson(res, 400, { error: 'checkpointId is required' });

      const result = await sprites.restore(checkpointId);
      pinecone._emit({
        sprite: 'base',
        op: 'VM_RESTORE',
        namespace: 'checkpoints',
        summary: `base ← restored Sprite VM to checkpoint ${checkpointId} in ${result.latencyMs}ms`,
        latencyMs: result.latencyMs
      });

      broadcast('status', sprites.getStatus());
      return sendJson(res, 200, { ok: true, restored: result, status: sprites.getStatus() });
    }

    if (req.method === 'POST' && url.pathname === '/api/reflog/search') {
      const body = await readJsonBody(req);
      const query = String(body.query || '').trim();
      if (!query) return sendJson(res, 200, { hits: [] });

      const resSearch = await pinecone.hybridSearch('checkpoints', query, {
        sprite: 'base',
        topK: 5,
        summary: `base ← [ns:checkpoints] Semantic VM Reflog search for "${query}"`
      });
      return sendJson(res, 200, resSearch);
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
});

async function boot() {
  await sprites.ensureBaseRunning();
  const initialCkpts = sprites.listCheckpoints();
  if (initialCkpts.length > 0 && pinecone.listNamespaceDocs('checkpoints').length === 0) {
    await indexCheckpointInPinecone(initialCkpts[0]);
  }
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n❄️  Snowglobe Control Room running at http://127.0.0.1:${PORT}`);
    console.log(`   Mode: ${sprites.mode} (Free-Plan Safe: max 3 Sprites)`);
    console.log(`   Base Budget Sprite: ${sprites.slots.base.url}`);
    console.log(`   Pinecone: ${pinecone.getConnectionInfo().label}\n`);
  });
}

boot().catch((err) => {
  console.error('Failed to boot Snowglobe:', err);
  process.exit(1);
});

let shuttingDown = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    if (shuttingDown) process.exit(1);
    shuttingDown = true;
    for (const res of sseClients) {
      try { res.end(); } catch {}
    }
    sseClients.clear();
    await sprites.shutdown();
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 300).unref();
  });
}
