import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT_DIR = path.resolve(new URL('../../', import.meta.url).pathname);
const BUDGET_SERVER_SCRIPT = path.join(ROOT_DIR, 'src/budget-app/server.mjs');

async function canUseFlyCli() {
  try {
    await execFileAsync('fly', ['auth', 'whoami'], { timeout: 6000 });
    return true;
  } catch {
    return Boolean(process.env.SPRITE_TOKEN || process.env.FLY_API_TOKEN);
  }
}

function parseCheckpointIdFromOutput(stdout = '', stderr = '') {
  const combined = `${stdout}\n${stderr}`;
  for (const line of combined.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) continue;
    try {
      const obj = JSON.parse(trimmed);
      const cand = obj.id || obj.ID || obj.version || obj.Version || obj.checkpoint_id || obj.data?.id || obj.data?.version;
      if (cand && /^v\d+$/i.test(String(cand))) return String(cand);
      if (typeof obj.data === 'string') {
        const m = obj.data.match(/\b(v\d+)\b/i);
        if (m) return m[1];
      }
    } catch {
      // not json line
    }
  }
  const createdMatch = combined.match(/Checkpoint\s+(v\d+)\b/i) || combined.match(/\b(v\d+)\b/);
  return createdMatch ? createdMatch[1] : null;
}

async function fetchLatestFlyCheckpointId(spriteName, org) {
  try {
    const args = ['sprites', 'checkpoint', 'list', '-s', spriteName, '--json'];
    if (org) args.push('-o', org);
    const { stdout } = await execFileAsync('fly', args, { timeout: 15000 });
    const parsed = JSON.parse(stdout);
    const list = Array.isArray(parsed) ? parsed : (parsed.checkpoints || []);
    const first = list[0];
    if (first) {
      return first.id || first.ID || first.version || first.Version || null;
    }
  } catch {
    try {
      const args = ['sprites', 'checkpoint', 'list', '-s', spriteName];
      if (org) args.push('-o', org);
      const { stdout } = await execFileAsync('fly', args, { timeout: 15000 });
      const m = stdout.match(/\b(v\d+)\b/);
      if (m) return m[1];
    } catch {
      // ignore
    }
  }
  return null;
}

async function resolveFlySpriteUrl(spriteName, org) {
  try {
    const args = ['sprites', 'url', '-s', spriteName, '--json'];
    if (org) args.push('-o', org);
    const { stdout } = await execFileAsync('fly', args, { timeout: 15000 });
    const parsed = JSON.parse(stdout);
    const url = parsed.url || parsed.URL || parsed.http_url;
    if (url) return String(url).replace(/\/$/, '');
  } catch {
    // fallback below
  }
  try {
    const args = ['sprites', 'url', '-s', spriteName];
    if (org) args.push('-o', org);
    const { stdout } = await execFileAsync('fly', args, { timeout: 15000 });
    const match = stdout.match(/https:\/\/[^\s]+/);
    if (match) return match[0].replace(/\/$/, '');
  } catch {
    // fallback below
  }
  return null;
}

async function isHealthy(url, timeoutMs = 4500) {
  if (!url) return false;
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForHealth(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isHealthy(url, 2000)) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Sprite service health at ${url}`);
}

export class SpriteEngine {
  constructor(options = {}) {
    this.mode = (options.mode || process.env.SNOWGLOBE_MODE || 'local').toLowerCase();
    this.dataDir = options.dataDir || path.join(ROOT_DIR, 'data');
    this.checkpointsDir = path.join(this.dataDir, 'checkpoints');
    this.spritesDir = path.join(this.dataDir, 'sprites');
    this.metaPath = path.join(this.dataDir, `checkpoints-index-${this.mode}.json`);

    this.flyOrg = process.env.FLY_ORG || '';
    this.flyCliReady = false;
    this.spriteNames = {
      base: process.env.SPRITE_BASE_NAME || 'snowglobe-base',
      'fork-a': process.env.SPRITE_FORK_A_NAME || 'snowglobe-fork-a',
      'fork-b': process.env.SPRITE_FORK_B_NAME || 'snowglobe-fork-b'
    };

    this.ports = {
      base: Number(process.env.BASE_BUDGET_PORT || 4101),
      'fork-a': Number(process.env.FORK_A_PORT || 4102),
      'fork-b': Number(process.env.FORK_B_PORT || 4103)
    };

    this.children = new Map();
    this.slots = {
      base: { id: 'base', name: this.spriteNames.base, status: 'stopped', url: this._slotUrl('base'), checkpointId: null },
      'fork-a': { id: 'fork-a', name: this.spriteNames['fork-a'], status: 'idle', url: null, checkpointId: null },
      'fork-b': { id: 'fork-b', name: this.spriteNames['fork-b'], status: 'idle', url: null, checkpointId: null }
    };

    fs.mkdirSync(this.checkpointsDir, { recursive: true });
    fs.mkdirSync(this.spritesDir, { recursive: true });
    this._loadCheckpoints();
  }

  _slotUrl(slot) {
    if (this.mode === 'sprites') {
      const envKey = slot === 'base' ? 'SPRITE_BASE_URL' : slot === 'fork-a' ? 'SPRITE_FORK_A_URL' : 'SPRITE_FORK_B_URL';
      if (process.env[envKey]) return process.env[envKey].replace(/\/$/, '');
      if (this.slots?.[slot]?.url) return this.slots[slot].url;
      return null;
    }
    return `http://127.0.0.1:${this.ports[slot]}`;
  }

  _dbPathFor(slot) {
    return path.join(this.spritesDir, slot, 'budget.sqlite');
  }

  _snapshotFileFor(checkpointId) {
    return path.join(this.checkpointsDir, `${this.mode}_${checkpointId}.snapshot.json`);
  }

  _loadCheckpoints() {
    try {
      if (fs.existsSync(this.metaPath)) {
        this.checkpoints = JSON.parse(fs.readFileSync(this.metaPath, 'utf8'));
        return;
      }
    } catch {
      // ignore
    }
    this.checkpoints = [];
  }

  _saveCheckpoints() {
    fs.writeFileSync(this.metaPath, JSON.stringify(this.checkpoints, null, 2));
  }

  listCheckpoints() {
    return [...this.checkpoints].reverse();
  }

  getStatus() {
    return {
      mode: this.mode,
      flyCliReady: this.flyCliReady,
      maxFreePlanSprites: 3,
      activeSpriteCount: Object.values(this.slots).filter((s) => s.status === 'running').length,
      slots: this.slots,
      checkpoints: this.listCheckpoints()
    };
  }

  async ensureBaseRunning() {
    if (this.mode === 'sprites') {
      this.flyCliReady = await canUseFlyCli();

      // Auto-discover all 3 Fly.io Sprite URLs so judges immediately see all 3 live universes!
      for (const slot of ['base', 'fork-a', 'fork-b']) {
        let url = this._slotUrl(slot);
        if (!url && this.flyCliReady) {
          url = await resolveFlySpriteUrl(this.spriteNames[slot], this.flyOrg);
        }
        if (url && (slot === 'base' || await isHealthy(url, 6000))) {
          this.slots[slot] = {
            ...this.slots[slot],
            status: 'running',
            url,
            updatedAt: new Date().toISOString()
          };
        }
      }

      if (this.checkpoints.length === 0) {
        const existingId = this.flyCliReady
          ? await fetchLatestFlyCheckpointId(this.spriteNames.base, this.flyOrg)
          : null;
        if (existingId) {
          await this._recordBaselineSnapshot(existingId, 'Clean baseline on Fly.io Sprite');
        } else {
          await this.checkpoint('Initial clean baseline on Fly.io Sprite', {
            layout: 'dashboard',
            prompt: 'Initial seeded SQLite budget tracker on Fly.io Sprite'
          });
        }
      }
      return this.slots.base;
    }

    if (!this.children.has('base')) {
      await this._startLocalChild('base');
    }
    if (this.checkpoints.length === 0) {
      await this.checkpoint('Initial clean baseline (Original Budget & Subscription Tracker)', {
        layout: 'dashboard',
        prompt: 'Initial seeded SQLite budget tracker'
      });
    }
    return this.slots.base;
  }

  async _recordBaselineSnapshot(checkpointId, comment) {
    const baseUrl = this.slots.base.url;
    let baseState = null;
    try {
      const [stRes, snapRes] = await Promise.all([
        fetch(`${baseUrl}/api/state`, { signal: AbortSignal.timeout(5000) }),
        fetch(`${baseUrl}/api/export-snapshot`, { signal: AbortSignal.timeout(5000) })
      ]);
      if (stRes.ok) baseState = await stRes.json();
      if (snapRes.ok) {
        fs.writeFileSync(this._snapshotFileFor(checkpointId), JSON.stringify(await snapRes.json(), null, 2));
      }
    } catch {
      // best effort
    }

    const record = {
      id: checkpointId,
      comment,
      createdAt: new Date().toISOString(),
      latencyMs: 0,
      layout: baseState?.config?.layout_mode || 'dashboard',
      variantLabel: baseState?.config?.variant_label || 'Base Sprite',
      prompt: 'Initial seeded SQLite budget tracker on Fly.io Sprite',
      schema: baseState?.schema || {},
      metrics: baseState?.metrics || {}
    };
    this.checkpoints.push(record);
    this._saveCheckpoints();
    this.slots.base.checkpointId = checkpointId;
    return record;
  }

  async _startLocalChild(slot) {
    await this._stopLocalChild(slot);
    const dbPath = this._dbPathFor(slot);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const port = this.ports[slot];

    const child = spawn(process.execPath, ['--no-warnings', BUDGET_SERVER_SCRIPT], {
      env: {
        ...process.env,
        BUDGET_PORT: String(port),
        BUDGET_DB_PATH: dbPath,
        SPRITE_ID: slot,
        SPRITE_NAME: this.spriteNames[slot]
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    child.stderr.on('data', (chunk) => {
      const msg = chunk.toString().trim();
      if (msg && !msg.includes('ExperimentalWarning')) {
        console.error(`[${slot}] ${msg}`);
      }
    });

    this.children.set(slot, child);
    const url = this._slotUrl(slot);
    await waitForHealth(url);

    this.slots[slot] = {
      ...this.slots[slot],
      status: 'running',
      url,
      port,
      updatedAt: new Date().toISOString()
    };
    return this.slots[slot];
  }

  async _stopLocalChild(slot) {
    const child = this.children.get(slot);
    if (child) {
      this.children.delete(slot);
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  async checkpoint(comment = 'Snowglobe snapshot', extra = {}) {
    const start = Date.now();
    const versionNum = this.checkpoints.length + 1;
    let checkpointId = `v${versionNum}`;
    const baseUrl = this.slots.base.url || this._slotUrl('base');

    if (this.mode === 'sprites') {
      if (this.flyCliReady) {
        const args = [
          'sprites', 'checkpoint', 'create',
          '-s', this.spriteNames.base,
          '--comment', comment,
          '--json'
        ];
        if (this.flyOrg) args.push('-o', this.flyOrg);
        const { stdout, stderr } = await execFileAsync('fly', args, { timeout: 30000 });
        const parsedId = parseCheckpointIdFromOutput(stdout, stderr)
          || await fetchLatestFlyCheckpointId(this.spriteNames.base, this.flyOrg);
        if (parsedId) checkpointId = parsedId;
      }
      // Also store a clean SQLite snapshot JSON for zero-token hosted restore/fork sync
      try {
        const snapRes = await fetch(`${baseUrl}/api/export-snapshot`, { signal: AbortSignal.timeout(5000) });
        if (snapRes.ok) {
          fs.writeFileSync(this._snapshotFileFor(checkpointId), JSON.stringify(await snapRes.json(), null, 2));
        }
      } catch {
        // best effort
      }
    } else {
      try {
        await fetch(`${baseUrl}/api/flush`, { method: 'POST', signal: AbortSignal.timeout(2000) });
      } catch {
        // best effort
      }
      const destDir = path.join(this.checkpointsDir, checkpointId);
      fs.mkdirSync(destDir, { recursive: true });
      const srcDb = this._dbPathFor('base');
      if (fs.existsSync(srcDb)) {
        fs.copyFileSync(srcDb, path.join(destDir, 'budget.sqlite'));
      }
    }

    let baseState = null;
    try {
      const res = await fetch(`${baseUrl}/api/state`, { signal: AbortSignal.timeout(4000) });
      if (res.ok) baseState = await res.json();
    } catch {
      // ignore
    }

    const latencyMs = Date.now() - start;
    const record = {
      id: checkpointId,
      comment,
      createdAt: new Date().toISOString(),
      latencyMs,
      layout: extra.layout || baseState?.config?.layout_mode || 'dashboard',
      variantLabel: baseState?.config?.variant_label || 'Base Sprite',
      prompt: extra.prompt || comment,
      schema: baseState?.schema || {},
      metrics: baseState?.metrics || {}
    };

    this.checkpoints.push(record);
    this._saveCheckpoints();
    this.slots.base.checkpointId = checkpointId;
    return record;
  }

  async forkFromCheckpoint(checkpointId, targetSlot) {
    const start = Date.now();
    const targetName = this.spriteNames[targetSlot];

    if (this.mode === 'sprites') {
      // Zero-token hosted mode (Control Room running inside snowglobe-base with 0 Fly tokens on disk):
      // Syncs the checkpoint snapshot cleanly onto the live pre-forked remote Sprite!
      if (!this.flyCliReady) {
        const url = this._slotUrl(targetSlot);
        if (!url) {
          throw new Error(`Missing ${targetSlot} Sprite URL. Run deploy-sprites.sh first.`);
        }
        const snapPath = this._snapshotFileFor(checkpointId);
        let snapData = null;
        if (fs.existsSync(snapPath)) {
          snapData = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
        } else {
          const baseUrl = this.slots.base.url || this._slotUrl('base');
          snapData = await fetch(`${baseUrl}/api/export-snapshot`, { signal: AbortSignal.timeout(6000) }).then((r) => r.json());
        }
        const res = await fetch(`${url}/api/import-snapshot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...snapData, replace: true }),
          signal: AbortSignal.timeout(12000)
        });
        if (!res.ok) throw new Error(`Failed syncing checkpoint ${checkpointId} to ${targetName}`);

        this.slots[targetSlot] = {
          ...this.slots[targetSlot],
          status: 'running',
          url,
          checkpointId,
          forkLatencyMs: Date.now() - start,
          updatedAt: new Date().toISOString()
        };
        return this.slots[targetSlot];
      }

      // Full Fly CLI mode: real destroy + `fly sprites fork`
      try {
        const destroyArgs = ['sprites', 'destroy', targetName, '--yes', '--wait'];
        if (this.flyOrg) destroyArgs.push('-o', this.flyOrg);
        await execFileAsync('fly', destroyArgs, { timeout: 60000 });
      } catch {
        // fork might not exist yet
      }

      const forkArgs = [
        'sprites', 'fork', this.spriteNames.base,
        '--checkpoint', checkpointId,
        '--name', targetName,
        '--yes',
        '--json'
      ];
      if (this.flyOrg) forkArgs.push('-o', this.flyOrg);
      const { stdout } = await execFileAsync('fly', forkArgs, { timeout: 60000 });

      let url = null;
      try {
        const parsed = JSON.parse(stdout);
        url = parsed.url || parsed.URL || null;
      } catch {
        // resolve below
      }
      if (!url) {
        url = await resolveFlySpriteUrl(targetName, this.flyOrg);
      }
      url = String(url).replace(/\/$/, '');

      try {
        const cfgArgs = ['sprites', 'config', 'update', targetName, '--url-auth', 'public', '--yes'];
        if (this.flyOrg) cfgArgs.push('-o', this.flyOrg);
        await execFileAsync('fly', cfgArgs, { timeout: 15000 });
      } catch {
        // best effort (inherited from base)
      }

      await waitForHealth(url, 25000);
      this.slots[targetSlot] = {
        ...this.slots[targetSlot],
        status: 'running',
        url,
        checkpointId,
        forkLatencyMs: Date.now() - start,
        updatedAt: new Date().toISOString()
      };
      return this.slots[targetSlot];
    }

    // Local mode
    const ckptFile = path.join(this.checkpointsDir, checkpointId, 'budget.sqlite');
    const srcFile = fs.existsSync(ckptFile) ? ckptFile : this._dbPathFor('base');
    const destFile = this._dbPathFor(targetSlot);

    await this._stopLocalChild(targetSlot);
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(destFile + suffix)) fs.unlinkSync(destFile + suffix);
    }
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, destFile);
    }

    const slotState = await this._startLocalChild(targetSlot);
    slotState.checkpointId = checkpointId;
    slotState.forkLatencyMs = Date.now() - start;
    return slotState;
  }

  async restore(checkpointId) {
    const start = Date.now();
    if (this.mode === 'sprites') {
      const baseUrl = this.slots.base.url || this._slotUrl('base');
      if (this.flyCliReady) {
        const restoreArgs = [
          'sprites', 'restore',
          '-s', this.spriteNames.base,
          '--yes',
          checkpointId
        ];
        if (this.flyOrg) restoreArgs.push('-o', this.flyOrg);
        await execFileAsync('fly', restoreArgs, { timeout: 35000 });
        await waitForHealth(baseUrl, 20000);
      } else {
        const snapPath = this._snapshotFileFor(checkpointId);
        if (!fs.existsSync(snapPath)) {
          throw new Error(`Snapshot ${checkpointId} not found`);
        }
        const snapData = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
        const res = await fetch(`${baseUrl}/api/import-snapshot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...snapData, replace: true }),
          signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) throw new Error(`Failed restoring checkpoint ${checkpointId} on base Sprite`);
      }
    } else {
      const ckptFile = path.join(this.checkpointsDir, checkpointId, 'budget.sqlite');
      if (!fs.existsSync(ckptFile)) {
        throw new Error(`Checkpoint ${checkpointId} not found`);
      }
      await this._stopLocalChild('base');
      const destFile = this._dbPathFor('base');
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(destFile + suffix)) fs.unlinkSync(destFile + suffix);
      }
      fs.copyFileSync(ckptFile, destFile);
      await this._startLocalChild('base');
    }

    const latencyMs = Date.now() - start;
    this.slots.base.checkpointId = checkpointId;
    this.slots.base.updatedAt = new Date().toISOString();
    return { ok: true, checkpointId, latencyMs };
  }

  async promoteFork(winnerSlot) {
    if (winnerSlot !== 'fork-a' && winnerSlot !== 'fork-b') {
      throw new Error('Winner must be fork-a or fork-b');
    }
    const start = Date.now();
    const preBackup = await this.checkpoint(`Auto-backup before promoting ${winnerSlot}`);

    if (this.mode === 'sprites') {
      const winnerUrl = this.slots[winnerSlot].url || this._slotUrl(winnerSlot);
      const baseUrl = this.slots.base.url || this._slotUrl('base');
      const winnerRes = await fetch(`${winnerUrl}/api/export-snapshot`, { signal: AbortSignal.timeout(8000) });
      if (!winnerRes.ok) throw new Error('Failed to export winning fork state');
      const snapshot = await winnerRes.json();
      const applyRes = await fetch(`${baseUrl}/api/import-snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...snapshot, replace: true }),
        signal: AbortSignal.timeout(10000)
      });
      if (!applyRes.ok) throw new Error('Failed to promote state onto base Sprite');
      this.slots.base.updatedAt = new Date().toISOString();
    } else {
      try {
        await fetch(`${this._slotUrl(winnerSlot)}/api/flush`, { method: 'POST', signal: AbortSignal.timeout(2000) });
      } catch {
        // best effort
      }
      const winnerDb = this._dbPathFor(winnerSlot);
      const baseDb = this._dbPathFor('base');
      await this._stopLocalChild('base');
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(baseDb + suffix)) fs.unlinkSync(baseDb + suffix);
      }
      fs.copyFileSync(winnerDb, baseDb);
      await this._startLocalChild('base');
    }

    const promotedCkpt = await this.checkpoint(`Promoted ${winnerSlot} to Main Reality`);
    return {
      ok: true,
      winnerSlot,
      backupCheckpointId: preBackup.id,
      promotedCheckpointId: promotedCkpt.id,
      latencyMs: Date.now() - start
    };
  }

  async shutdown() {
    for (const slot of ['base', 'fork-a', 'fork-b']) {
      await this._stopLocalChild(slot);
    }
  }
}
