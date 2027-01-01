import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PINECONE_API_VERSION = '2026-10';

// Semantic concept map so local RRF simulation behaves meaningfully when offline/unconfigured
const CONCEPT_GROUPS = [
  ['streaming', 'netflix', 'hulu', 'paramount', 'espn', 'showtime', 'tv', 'video', 'watch', 'entertainment', 'forgotten', 'unused', 'zombie'],
  ['coffee', 'cafe', 'cortado', 'espresso', 'caffeine', 'blue', 'bottle', 'pastry', 'latte', 'morning', 'treat'],
  ['food', 'late', 'night', 'impulse', 'delivery', 'ubereats', 'uber', 'eats', 'doordash', 'burrito', 'thai', 'dumplings', 'dinner', 'groceries', 'whole', 'trader'],
  ['cloud', 'aws', 'dev', 'nat', 'gateway', 'idle', 'cloudflare', 'openai', 'chatgpt', 'software', 'adobe', 'saas', 'infra'],
  ['shopping', 'amazon', 'amzn', 'mktp', 'gadgets', 'usb', 'sweater', 'target', 'gifts', 'holiday', 'ugly'],
  ['gym', 'fitness', 'health', 'equinox', 'workout', 'membership', 'club'],
  ['travel', 'rides', 'lyft', 'uber', 'airport', 'sfo', 'flight', 'commute'],
  ['audit', 'cfo', 'table', 'roi', 'burn', 'runway', 'kill-list', 'zombie'],
  ['kanban', 'board', 'columns', 'swimlanes', 'triage', 'cards', 'impulse', 'radar'],
  ['calendar', 'timeline', 'schedule', 'billing', 'wave', 'day', 'renewal', 'countdown'],
  ['sweater', 'christmas', 'tacky', 'holiday', 'santa', 'knitted', 'festive', 'naughty'],
  ['migration', 'sql', 'sqlite', 'alter', 'table', 'schema', 'column', 'savings', 'goals', 'recurring', 'total']
];

function tokenize(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9*$_.+-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function conceptVector(text = '') {
  const tokens = tokenize(text);
  const vec = new Map();
  for (const tok of tokens) {
    vec.set(`t:${tok}`, (vec.get(`t:${tok}`) || 0) + 1);
    if (tok.length >= 4) {
      vec.set(`p:${tok.slice(0, 4)}`, (vec.get(`p:${tok.slice(0, 4)}`) || 0) + 0.5);
    }
    CONCEPT_GROUPS.forEach((group, idx) => {
      if (group.some((w) => tok.includes(w) || w.includes(tok))) {
        vec.set(`c:${idx}`, (vec.get(`c:${idx}`) || 0) + 1.8);
      }
    });
  }
  return vec;
}

export function cosineSimilarityText(a, b) {
  const va = conceptVector(a);
  const vb = conceptVector(b);
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (const v of va.values()) magA += v * v;
  for (const v of vb.values()) magB += v * v;
  for (const [k, v] of va.entries()) {
    if (vb.has(k)) dot += v * vb.get(k);
  }
  if (!magA || !magB) return 0;
  return Number((dot / (Math.sqrt(magA) * Math.sqrt(magB))).toFixed(4));
}

function bm25LikeScore(queryText, docText) {
  const qTokens = tokenize(queryText);
  const dTextLower = String(docText || '').toLowerCase();
  const dTokens = tokenize(docText);
  if (!qTokens.length || !dTokens.length) return 0;
  let score = 0;
  for (const qt of qTokens) {
    if (dTextLower.includes(qt)) score += 2.0;
    const exactMatches = dTokens.filter((dt) => dt === qt).length;
    score += exactMatches * 1.5;
  }
  return score / Math.sqrt(dTokens.length + 4);
}

export function discoverSpritesConnector(service = 'pinecone') {
  const attempts = [
    ['connectors', 'find', service],
    ['--json', 'connectors', 'find', service],
    ['connectors', 'list', '--json'],
    ['connectors', 'list']
  ];
  for (const args of attempts) {
    try {
      const raw = execFileSync('sprite-env', args, {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      if (!raw || !raw.trim()) continue;

      // 1) Try JSON parsing first
      try {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : (parsed.connectors || parsed.connections || [parsed]);
        const match = list.find((c) => {
          const blob = JSON.stringify(c || {}).toLowerCase();
          return blob.includes(service.toLowerCase()) && (c.gateway_base_url || c.gateway_url || c.status === 'connected');
        }) || list[0];
        if (match && (match.gateway_base_url || match.gateway_url)) {
          return {
            connected: true,
            provider: service,
            gatewayBaseUrl: match.gateway_base_url || match.gateway_url,
            connectionId: match.connection_id || match.id || service
          };
        }
      } catch {
        // 2) Fallback: extract gateway URL directly from human-readable output
        const urlMatch = raw.match(/https?:\/\/[^\s"'<>]*\/v1\/gateway\/[^\s"'<>]+/i);
        if (urlMatch && urlMatch[0].toLowerCase().includes(service.toLowerCase())) {
          return {
            connected: true,
            provider: service,
            gatewayBaseUrl: urlMatch[0].replace(/\/+$/, ''),
            connectionId: service
          };
        }
      }
    } catch {
      // try next form
    }
  }
  return { connected: false, provider: service };
}

export class PineconeSwarmClient {
  constructor(options = {}) {
    this.dataDir = options.dataDir || path.resolve(process.cwd(), 'data');
    this.localStorePath = path.join(this.dataDir, 'pinecone-local-store.json');
    this.indexName = options.indexName || process.env.PINECONE_INDEX_NAME || 'snowglobe-swarm';
    this.indexHost = (options.indexHost || process.env.PINECONE_INDEX_HOST || '').replace(/\/$/, '');
    this.apiKey = options.apiKey || process.env.PINECONE_API_KEY || '';
    this.connector = discoverSpritesConnector('pinecone');

    this.events = [];
    this.listeners = new Set();

    fs.mkdirSync(this.dataDir, { recursive: true });
    this._loadLocalStore();
  }

  getConnectionInfo() {
    if (this.connector.connected && this.connector.gatewayBaseUrl) {
      return {
        mode: 'sprites-connector',
        label: 'Pinecone 2026-10 Documents API (Sprites Connector)',
        secretsOnSprite: 0,
        gatewayBaseUrl: this.connector.gatewayBaseUrl,
        indexName: this.indexName,
        indexHost: this.indexHost || 'connector-managed',
        apiVersion: PINECONE_API_VERSION
      };
    }
    if (this.apiKey && this.indexHost) {
      return {
        mode: 'direct-api',
        label: 'Pinecone 2026-10 Documents API (Direct Key)',
        secretsOnSprite: 1,
        indexName: this.indexName,
        indexHost: this.indexHost,
        apiVersion: PINECONE_API_VERSION
      };
    }
    return {
      mode: 'local-hybrid-sim',
      label: 'Local Hybrid RRF Simulator (Set Pinecone Connector or API Key for Cloud)',
      secretsOnSprite: 0,
      indexName: this.indexName,
      indexHost: 'local-file-store',
      apiVersion: PINECONE_API_VERSION
    };
  }

  onEvent(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getRecentEvents(limit = 40) {
    return this.events.slice(-limit);
  }

  _emit(evt) {
    const full = {
      id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      mode: this.getConnectionInfo().mode,
      ...evt
    };
    this.events.push(full);
    if (this.events.length > 200) this.events.shift();
    for (const fn of this.listeners) {
      try {
        fn(full);
      } catch {
        // ignore listener failure
      }
    }
    return full;
  }

  _loadLocalStore() {
    try {
      if (fs.existsSync(this.localStorePath)) {
        this.localStore = JSON.parse(fs.readFileSync(this.localStorePath, 'utf8'));
        return;
      }
    } catch {
      // recreate clean
    }
    this.localStore = { namespaces: {} };
  }

  _saveLocalStore() {
    try {
      fs.writeFileSync(this.localStorePath, JSON.stringify(this.localStore, null, 2));
    } catch {
      // ignore
    }
  }

  _getEndpointAndHeaders(subpath) {
    const info = this.getConnectionInfo();
    const headers = {
      'Content-Type': 'application/json',
      'X-Pinecone-Api-Version': PINECONE_API_VERSION
    };
    if (info.mode === 'sprites-connector') {
      const base = this.connector.gatewayBaseUrl.replace(/\/$/, '');
      // Fly.io Sprites Pinecone Connector resolves index hosts automatically by index name:
      // http://sprite.internal/v1/gateway/pinecone/<conn_id>/indexes/<index_name>/namespaces/<ns>/documents/...
      return { url: `${base}/indexes/${encodeURIComponent(this.indexName)}${subpath}`, headers };
    }
    if (info.mode === 'direct-api') {
      headers['Api-Key'] = this.apiKey;
      const base = this.indexHost.startsWith('http') ? this.indexHost : `https://${this.indexHost}`;
      return { url: `${base}${subpath}`, headers };
    }
    return null;
  }

  async upsertDocuments(namespace, documents, meta = {}) {
    const start = Date.now();
    const normalizedDocs = documents.map((d) => ({
      _id: String(d._id),
      body: String(d.body ?? d.content ?? ''),
      content: String(d.content ?? d.body ?? ''),
      ...d
    }));

    // Always mirror into local cache for instant fallback & inspection
    if (!this.localStore.namespaces[namespace]) {
      this.localStore.namespaces[namespace] = {};
    }
    for (const doc of normalizedDocs) {
      this.localStore.namespaces[namespace][doc._id] = doc;
    }
    this._saveLocalStore();

    let remoteUsed = false;
    let remoteError = null;
    const req = this._getEndpointAndHeaders(`/namespaces/${encodeURIComponent(namespace)}/documents/upsert`);

    if (req) {
      try {
        const res = await fetch(req.url, {
          method: 'POST',
          headers: req.headers,
          body: JSON.stringify({ documents: normalizedDocs }),
          signal: AbortSignal.timeout(8000)
        });
        if (res.ok) {
          remoteUsed = true;
        } else {
          remoteError = `HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`;
        }
      } catch (err) {
        remoteError = err.message;
      }
    }

    const latencyMs = Date.now() - start;
    this._emit({
      sprite: meta.sprite || 'base',
      op: 'UPSERT',
      namespace,
      count: normalizedDocs.length,
      summary: meta.summary || `Upserted ${normalizedDocs.length} doc(s) to ns:${namespace}`,
      remoteUsed,
      remoteError,
      latencyMs,
      sampleId: normalizedDocs[0]?._id
    });

    return { ok: true, count: normalizedDocs.length, remoteUsed, remoteError, latencyMs };
  }

  async hybridSearch(namespace, queryText, options = {}) {
    const start = Date.now();
    const topK = options.topK || 6;
    const filter = options.filter || undefined;

    let hits = null;
    let remoteUsed = false;
    let remoteError = null;

    const req = this._getEndpointAndHeaders(`/namespaces/${encodeURIComponent(namespace)}/documents/search`);
    if (req) {
      try {
        const payload = {
          score_by: [
            { type: 'text', fields: ['body'], query: queryText },
            { type: 'embed', fields: ['content'], query: queryText }
          ],
          fusion: { type: 'rrf', include_scores: true },
          top_k: topK
        };
        if (filter) payload.filter = filter;

        const res = await fetch(req.url, {
          method: 'POST',
          headers: req.headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(8000)
        });

        if (res.ok) {
          const data = await res.json();
          const rawHits = data.matches || data.result?.hits || data.hits || data.documents || [];
          hits = rawHits.map((h) => ({
            _id: h._id || h.id,
            _score: Number((h._score ?? h.score ?? 0).toFixed(4)),
            fields: h.fields || h
          }));
          remoteUsed = true;
        } else {
          remoteError = `HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`;
        }
      } catch (err) {
        remoteError = err.message;
      }
    }

    if (!hits) {
      hits = this._localHybridRrfSearch(namespace, queryText, topK, filter);
    }

    const latencyMs = Date.now() - start;
    this._emit({
      sprite: options.sprite || 'base',
      op: 'HYBRID_RRF_SEARCH',
      namespace,
      query: queryText,
      hitCount: hits.length,
      topScore: hits[0]?._score ?? 0,
      summary: options.summary || `Hybrid RRF search in ns:${namespace} for "${queryText.slice(0, 52)}" → ${hits.length} hit(s)`,
      remoteUsed,
      remoteError,
      latencyMs
    });

    return { hits, remoteUsed, remoteError, latencyMs };
  }

  _localHybridRrfSearch(namespace, queryText, topK = 6, filter = null) {
    const nsDocs = Object.values(this.localStore.namespaces[namespace] || {});
    const filtered = filter
      ? nsDocs.filter((doc) => Object.entries(filter).every(([k, v]) => doc[k] === v))
      : nsDocs;

    if (!filtered.length) return [];

    // Rank 1: BM25-like full-text score on `body`
    const textScored = filtered
      .map((doc) => ({ doc, s: bm25LikeScore(queryText, doc.body) }))
      .sort((a, b) => b.s - a.s);

    // Rank 2: Semantic concept similarity on `content`
    const embedScored = filtered
      .map((doc) => ({ doc, s: cosineSimilarityText(queryText, doc.content) }))
      .sort((a, b) => b.s - a.s);

    const k = 60;
    const rrfMap = new Map();

    textScored.forEach((item, idx) => {
      if (item.s <= 0) return;
      const entry = rrfMap.get(item.doc._id) || { doc: item.doc, rrf: 0, textScore: 0, semanticScore: 0 };
      entry.rrf += 1 / (k + idx + 1);
      entry.textScore = Number(item.s.toFixed(3));
      rrfMap.set(item.doc._id, entry);
    });

    embedScored.forEach((item, idx) => {
      if (item.s <= 0) return;
      const entry = rrfMap.get(item.doc._id) || { doc: item.doc, rrf: 0, textScore: 0, semanticScore: 0 };
      entry.rrf += 1 / (k + idx + 1);
      entry.semanticScore = Number(item.s.toFixed(3));
      rrfMap.set(item.doc._id, entry);
    });

    return Array.from(rrfMap.values())
      .sort((a, b) => b.rrf - a.rrf)
      .slice(0, topK)
      .map((item) => ({
        _id: item.doc._id,
        // Normalized user-friendly RRF score alongside raw signals
        _score: Number((item.rrf * 30).toFixed(4)),
        _signals: {
          bm25_full_text: item.textScore,
          semantic_embed: item.semanticScore,
          rrf_raw: Number(item.rrf.toFixed(5))
        },
        fields: item.doc
      }));
  }

  listNamespaceDocs(namespace) {
    return Object.values(this.localStore.namespaces[namespace] || {});
  }

  getNamespaceStats() {
    const out = {};
    for (const [ns, docs] of Object.entries(this.localStore.namespaces || {})) {
      out[ns] = Object.keys(docs).length;
    }
    return out;
  }
}
