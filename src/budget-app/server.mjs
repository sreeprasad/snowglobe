import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { loadLocalEnv } from '../lib/env.mjs';
import { BudgetDB } from '../lib/budget-db.mjs';
import { PineconeSwarmClient } from '../lib/pinecone.mjs';

loadLocalEnv();

const ROOT_DIR = path.resolve(new URL('../../', import.meta.url).pathname);
const PORT = Number(process.env.BUDGET_PORT || (process.env.SNOWGLOBE_MODE === 'sprites' ? 8080 : 4101));
const SPRITE_ID = process.env.SPRITE_ID || 'base';
const SPRITE_NAME = process.env.SPRITE_NAME || os.hostname() || `snowglobe-${SPRITE_ID}`;
const DB_PATH = process.env.BUDGET_DB_PATH || path.join(ROOT_DIR, 'data', 'sprites', SPRITE_ID, 'budget.sqlite');
const INDEX_HTML_PATH = path.join(ROOT_DIR, 'src/budget-app/public/index.html');

const db = new BudgetDB(DB_PATH, SPRITE_ID);
const pinecone = new PineconeSwarmClient({ dataDir: path.join(ROOT_DIR, 'data') });

async function syncTransactionsToPinecone() {
  const state = db.getState();
  const docs = [
    ...state.transactions.map((t) => ({
      _id: `${t.id}`,
      body: `${t.merchant} ${t.clean_name} ${t.category} $${t.amount} ${t.date} ${t.notes}`,
      content: `${t.clean_name} at ${t.merchant} (${t.category}) costing $${t.amount} on ${t.date}. ${t.notes}`,
      kind: 'transaction',
      category: t.category,
      amount: t.amount,
      merchant: t.merchant,
      date: t.date
    })),
    ...state.subscriptions.map((s) => ({
      _id: `${s.id}`,
      body: `${s.name} ${s.merchant_code} ${s.category} $${s.amount}/mo status:${s.status} unused:${s.last_used_days_ago}d ${s.notes}`,
      content: `Recurring subscription ${s.name} (${s.merchant_code}, ${s.category}) $${s.amount}/month billed day ${s.billing_day}, status ${s.status}, last used ${s.last_used_days_ago} days ago. ${s.notes}`,
      kind: 'subscription',
      category: s.category,
      amount: s.amount,
      merchant: s.merchant_code,
      status: s.status,
      last_used_days_ago: s.last_used_days_ago
    }))
  ];
  await pinecone.upsertDocuments('transactions', docs, {
    sprite: SPRITE_ID,
    summary: `${SPRITE_ID} → [ns:transactions] indexed ${docs.length} budget docs for hybrid RRF search`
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
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, { ok: true, spriteId: SPRITE_ID, spriteName: SPRITE_NAME });
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      const st = db.getState();
      return sendJson(res, 200, {
        ...st,
        spriteId: st.config?.sprite_id_override || SPRITE_ID,
        spriteName: st.config?.sprite_name_override || SPRITE_NAME,
        pinecone: pinecone.getConnectionInfo()
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/transactions') {
      const body = await readJsonBody(req);
      const created = db.addTransaction(body);
      await pinecone.upsertDocuments('transactions', [{
        _id: created.id,
        body: `${created.merchant} ${created.clean_name} ${created.category} $${created.amount} ${created.date} ${created.notes}`,
        content: `${created.clean_name} at ${created.merchant} (${created.category}) costing $${created.amount} on ${created.date}. ${created.notes}`,
        kind: 'transaction',
        category: created.category,
        amount: created.amount,
        merchant: created.merchant,
        date: created.date
      }], {
        sprite: SPRITE_ID,
        summary: `${SPRITE_ID} → [ns:transactions] added "${created.clean_name}" ($${created.amount})`
      });
      return sendJson(res, 201, { ok: true, transaction: created, state: db.getState() });
    }

    if (req.method === 'POST' && url.pathname === '/api/subscriptions/kill-zombies') {
      const zombies = db.listSubscriptions().filter((s) => s.status === 'active' && Number(s.last_used_days_ago) >= 30);
      for (const z of zombies) {
        db.toggleSubscription(z.id);
      }
      return sendJson(res, 200, { ok: true, killedCount: zombies.length, state: db.getState() });
    }

    if (req.method === 'POST' && url.pathname.startsWith('/api/subscriptions/') && url.pathname.endsWith('/toggle')) {
      const id = decodeURIComponent(url.pathname.split('/')[3]);
      const updated = db.toggleSubscription(id);
      if (!updated) return sendJson(res, 404, { error: 'Subscription not found' });
      return sendJson(res, 200, { ok: true, subscription: updated, state: db.getState() });
    }

    if (req.method === 'POST' && url.pathname === '/api/search') {
      const body = await readJsonBody(req);
      const q = String(body.query || '').trim();
      if (!q) return sendJson(res, 200, { hits: [], query: '' });
      const result = await pinecone.hybridSearch('transactions', q, {
        sprite: SPRITE_ID,
        topK: 6,
        summary: `${SPRITE_ID} ← [ns:transactions] hybrid RRF search "${q}"`
      });
      return sendJson(res, 200, { query: q, ...result, connection: pinecone.getConnectionInfo() });
    }

    if (req.method === 'POST' && url.pathname === '/api/mutate') {
      const body = await readJsonBody(req);
      let migration = null;
      if (body.migration_sql) {
        migration = db.applyMigration(
          body.migration_sql,
          body.migration_description || 'Agent SQLite migration',
          SPRITE_ID
        );
      }
      const configKeys = [
        'variant_label',
        'layout_mode',
        'theme_accent',
        'tagline',
        'sweater_mode',
        'mutation_summary',
        'sprite_id_override',
        'sprite_name_override'
      ];
      for (const k of configKeys) {
        if (body[k] !== undefined) db.setConfig(k, body[k]);
      }
      return sendJson(res, 200, { ok: true, migration, state: db.getState() });
    }

    if (req.method === 'POST' && url.pathname === '/api/flush') {
      try {
        db.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch {
        // ignore
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/export-snapshot') {
      const st = db.getState();
      return sendJson(res, 200, {
        config: st.config,
        migrations: st.migrations,
        budgets: db.listBudgets(),
        subscriptions: st.subscriptions,
        transactions: st.transactions,
        extraSavingsGoals: st.extraSavingsGoals || []
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/import-snapshot') {
      const snap = await readJsonBody(req);
      // Full clean restore when replace !== false
      if (snap.subscriptions) {
        db.db.exec('DELETE FROM subscriptions');
        const ins = db.db.prepare(
          `INSERT INTO subscriptions (id, name, merchant_code, category, amount, billing_day, status, last_used_days_ago, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const s of snap.subscriptions) {
          ins.run(s.id, s.name, s.merchant_code, s.category, s.amount, s.billing_day, s.status, s.last_used_days_ago, s.notes || '');
        }
      }
      if (snap.transactions) {
        db.db.exec('DELETE FROM transactions');
        const ins = db.db.prepare(
          `INSERT INTO transactions (id, date, merchant, clean_name, category, amount, type, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const t of snap.transactions) {
          ins.run(t.id, t.date, t.merchant, t.clean_name, t.category, t.amount, t.type || 'expense', t.notes || '');
        }
      }
      if (snap.extraSavingsGoals && snap.extraSavingsGoals.length > 0) {
        db.db.exec(`
          CREATE TABLE IF NOT EXISTS savings_goals (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            target_amount REAL NOT NULL,
            saved_amount REAL NOT NULL DEFAULT 0,
            source_hint TEXT DEFAULT ''
          );
          DELETE FROM savings_goals;
        `);
        const insG = db.db.prepare(
          'INSERT INTO savings_goals (id, title, target_amount, saved_amount, source_hint) VALUES (?, ?, ?, ?, ?)'
        );
        for (const g of snap.extraSavingsGoals) {
          insG.run(g.id, g.title, g.target_amount, g.saved_amount, g.source_hint || '');
        }
      } else if (snap.replace) {
        db.db.exec('DROP TABLE IF EXISTS savings_goals;');
      }
      if (snap.migrations && !snap.replace) {
        for (const m of [...snap.migrations].reverse()) {
          if (m.status === 'applied' && m.sql_text) {
            db.applyMigration(m.sql_text, `Promoted: ${m.description}`, SPRITE_ID);
          }
        }
      }
      if (snap.config) {
        for (const [k, v] of Object.entries(snap.config)) {
          if (k === 'sprite_id_override' || k === 'sprite_name_override') continue;
          db.setConfig(k, v);
        }
      }
      return sendJson(res, 200, { ok: true, state: db.getState() });
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', async () => {
  if (SPRITE_ID === 'base') {
    try {
      await syncTransactionsToPinecone();
    } catch {
      // non-fatal
    }
  }
  console.log(`[budget-app:${SPRITE_ID}] listening on http://127.0.0.1:${PORT} (db: ${DB_PATH})`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    db.close();
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 200).unref();
  });
}
