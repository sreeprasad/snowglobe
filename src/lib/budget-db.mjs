import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SEED_BUDGETS = [
  { category: 'Subscriptions', monthly_limit: 180 },
  { category: 'Food & Coffee', monthly_limit: 420 },
  { category: 'Cloud & Dev', monthly_limit: 150 },
  { category: 'Shopping', monthly_limit: 260 },
  { category: 'Health & Fitness', monthly_limit: 160 },
  { category: 'Travel & Rides', monthly_limit: 200 }
];

const SEED_SUBSCRIPTIONS = [
  { id: 'sub_01', name: 'Netflix 4K Ultra', merchant_code: 'NETFLIX.COM*8821', category: 'Subscriptions', amount: 22.99, billing_day: 3, status: 'active', last_used_days_ago: 2, notes: 'Family streaming plan watched every weekend' },
  { id: 'sub_02', name: 'Hulu + ESPN Bundle', merchant_code: 'HULU*BUNDLE-9910', category: 'Subscriptions', amount: 18.99, billing_day: 7, status: 'active', last_used_days_ago: 64, notes: 'Forgotten streaming bundle barely opened in two months' },
  { id: 'sub_03', name: 'Spotify Duo', merchant_code: 'SPOTIFY*USA-441', category: 'Subscriptions', amount: 16.99, billing_day: 11, status: 'active', last_used_days_ago: 0, notes: 'Daily music and podcasts on commute' },
  { id: 'sub_04', name: 'Adobe Creative Cloud', merchant_code: 'ADOBE*CREATIVECLD', category: 'Cloud & Dev', amount: 59.99, billing_day: 14, status: 'active', last_used_days_ago: 41, notes: 'Expensive design suite signed up for one holiday poster' },
  { id: 'sub_05', name: 'Equinox Digital + Club', merchant_code: 'EQUINOX*MEMB-77', category: 'Health & Fitness', amount: 145.00, billing_day: 1, status: 'active', last_used_days_ago: 29, notes: 'Gym membership rarely visited in December' },
  { id: 'sub_06', name: 'ChatGPT Plus', merchant_code: 'OPENAI*CHATGPT', category: 'Cloud & Dev', amount: 20.00, billing_day: 19, status: 'active', last_used_days_ago: 1, notes: 'Daily AI assistant subscription' },
  { id: 'sub_07', name: 'Paramount+ Showtime', merchant_code: 'PARAMOUNT*PLUS02', category: 'Subscriptions', amount: 12.99, billing_day: 22, status: 'active', last_used_days_ago: 88, notes: 'Forgotten free trial that converted to paid streaming' },
  { id: 'sub_08', name: 'Cloudflare Pro', merchant_code: 'CLOUDFLARE*PRO', category: 'Cloud & Dev', amount: 20.00, billing_day: 26, status: 'active', last_used_days_ago: 4, notes: 'Side project DNS and edge routing' }
];

const SEED_TRANSACTIONS = [
  { id: 'tx_01', date: '2026-12-29', merchant: 'AMZN*MKTP US*2K91A', clean_name: 'Amazon Marketplace — USB-C Hub & Cables', category: 'Shopping', amount: 64.50, type: 'expense', notes: 'Impulse desk gadgets order late Tuesday' },
  { id: 'tx_02', date: '2026-12-28', merchant: 'UBER EATS*MIDNIGHT', clean_name: 'Uber Eats — Thai Curry & Dumplings', category: 'Food & Coffee', amount: 47.80, type: 'expense', notes: 'Late night impulse food delivery after coding' },
  { id: 'tx_03', date: '2026-12-27', merchant: 'BLUE BOTTLE #019', clean_name: 'Blue Bottle Coffee — Oat Cortado', category: 'Food & Coffee', amount: 7.75, type: 'expense', notes: 'Specialty coffee morning treat' },
  { id: 'tx_04', date: '2026-12-26', merchant: 'AWS*EMEA-OVERAGE', clean_name: 'AWS NAT Gateway Idle Charge', category: 'Cloud & Dev', amount: 38.40, type: 'expense', notes: 'Forgotten cloud NAT gateway burning idle compute money' },
  { id: 'tx_05', date: '2026-12-24', merchant: 'WHOLE FOODS MKT #102', clean_name: 'Whole Foods Market — Holiday Groceries', category: 'Food & Coffee', amount: 156.20, type: 'expense', notes: 'Christmas dinner ingredients and snacks' },
  { id: 'tx_06', date: '2026-12-23', merchant: 'AMZN*MKTP US*9P44Z', clean_name: 'Amazon Marketplace — Ugly LED Sweater', category: 'Shopping', amount: 42.99, type: 'expense', notes: 'Holiday party tacky light-up sweater' },
  { id: 'tx_07', date: '2026-12-21', merchant: 'DOORDASH*TAQUERIA', clean_name: 'DoorDash — Late Night Burrito Bowl', category: 'Food & Coffee', amount: 34.60, type: 'expense', notes: 'Late night impulse food delivery during hackathon' },
  { id: 'tx_08', date: '2026-12-19', merchant: 'LYFT*AIRPORT-SFO', clean_name: 'Lyft Ride to SFO Terminal 2', category: 'Travel & Rides', amount: 68.00, type: 'expense', notes: 'Airport rideshare for holiday travel' },
  { id: 'tx_09', date: '2026-12-18', merchant: 'TRADER JOES #084', clean_name: 'Trader Joes Weekly Groceries', category: 'Food & Coffee', amount: 89.30, type: 'expense', notes: 'Pantry staples and frozen meals' },
  { id: 'tx_10', date: '2026-12-15', merchant: 'TARGET*HOLIDAY-04', clean_name: 'Target — Wrapping Paper & Gifts', category: 'Shopping', amount: 112.40, type: 'expense', notes: 'Holiday gifts and stocking stuffers' },
  { id: 'tx_11', date: '2026-12-12', merchant: 'BLUE BOTTLE #019', clean_name: 'Blue Bottle Coffee — Pour Over + Pastry', category: 'Food & Coffee', amount: 14.25, type: 'expense', notes: 'Afternoon caffeine boost' },
  { id: 'tx_12', date: '2026-12-08', merchant: 'UBER*DOWNTOWN', clean_name: 'Uber — Dinner Ride Home', category: 'Travel & Rides', amount: 26.50, type: 'expense', notes: 'Rainy night rideshare' }
];

export class BudgetDB {
  constructor(dbPath, spriteId = 'base') {
    this.dbPath = dbPath;
    this.spriteId = spriteId;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.init();
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS budgets (
        category TEXT PRIMARY KEY,
        monthly_limit REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        merchant_code TEXT NOT NULL,
        category TEXT NOT NULL,
        amount REAL NOT NULL,
        billing_day INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        last_used_days_ago INTEGER NOT NULL DEFAULT 0,
        notes TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        merchant TEXT NOT NULL,
        clean_name TEXT NOT NULL,
        category TEXT NOT NULL,
        amount REAL NOT NULL,
        type TEXT NOT NULL DEFAULT 'expense',
        notes TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS app_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS migration_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        sprite_id TEXT NOT NULL,
        description TEXT NOT NULL,
        sql_text TEXT NOT NULL,
        status TEXT NOT NULL
      );
    `);

    const count = this.db.prepare('SELECT COUNT(*) AS c FROM transactions').get().c;
    if (count === 0) {
      this.seed();
    }
  }

  seed() {
    const insertBudget = this.db.prepare(
      'INSERT OR IGNORE INTO budgets (category, monthly_limit) VALUES (?, ?)'
    );
    for (const b of SEED_BUDGETS) {
      insertBudget.run(b.category, b.monthly_limit);
    }

    const insertSub = this.db.prepare(
      `INSERT OR IGNORE INTO subscriptions
       (id, name, merchant_code, category, amount, billing_day, status, last_used_days_ago, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of SEED_SUBSCRIPTIONS) {
      insertSub.run(
        s.id, s.name, s.merchant_code, s.category, s.amount,
        s.billing_day, s.status, s.last_used_days_ago, s.notes
      );
    }

    const insertTx = this.db.prepare(
      `INSERT OR IGNORE INTO transactions
       (id, date, merchant, clean_name, category, amount, type, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const t of SEED_TRANSACTIONS) {
      insertTx.run(
        t.id, t.date, t.merchant, t.clean_name, t.category, t.amount, t.type, t.notes
      );
    }

    this.setConfig('variant_label', 'Original Reality (Base Sprite)');
    this.setConfig('layout_mode', 'dashboard');
    this.setConfig('theme_accent', '#38bdf8');
    this.setConfig('tagline', 'Live SQLite Personal Budget & Subscription Tracker');
    this.setConfig('sweater_mode', 'false');
    this.setConfig('mutation_summary', 'Baseline stateful SQLite budget tracker running on Sprite 1.');
    this.setConfig('custom_widgets', JSON.stringify([]));
  }

  setConfig(key, value) {
    this.db.prepare(
      'INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, String(value));
  }

  getConfigMap() {
    const rows = this.db.prepare('SELECT key, value FROM app_config').all();
    const out = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  listBudgets() {
    return this.db.prepare('SELECT * FROM budgets ORDER BY monthly_limit DESC').all();
  }

  listSubscriptions() {
    return this.db.prepare('SELECT * FROM subscriptions ORDER BY amount DESC').all();
  }

  listTransactions() {
    return this.db.prepare('SELECT * FROM transactions ORDER BY date DESC, id DESC').all();
  }

  listMigrations() {
    return this.db.prepare('SELECT * FROM migration_history ORDER BY id DESC LIMIT 20').all();
  }

  addTransaction({ date, merchant, clean_name, category, amount, notes = '' }) {
    const id = `tx_${Date.now().toString(36)}`;
    this.db.prepare(
      `INSERT INTO transactions (id, date, merchant, clean_name, category, amount, type, notes)
       VALUES (?, ?, ?, ?, ?, ?, 'expense', ?)`
    ).run(
      id,
      date || new Date().toISOString().slice(0, 10),
      merchant || clean_name || 'MANUAL ENTRY',
      clean_name || merchant || 'New Expense',
      category || 'Shopping',
      Number(amount) || 0,
      notes
    );
    return this.db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
  }

  addSubscription({ name, merchant_code, category, amount, billing_day, notes = '' }) {
    const id = `sub_${Date.now().toString(36)}`;
    this.db.prepare(
      `INSERT INTO subscriptions (id, name, merchant_code, category, amount, billing_day, status, last_used_days_ago, notes)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 0, ?)`
    ).run(
      id,
      name || 'New Subscription',
      merchant_code || (name || 'SUB').toUpperCase().replace(/\s+/g, '*'),
      category || 'Subscriptions',
      Number(amount) || 9.99,
      Number(billing_day) || 15,
      notes
    );
    return this.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
  }

  toggleSubscription(id) {
    const existing = this.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
    if (!existing) return null;
    const nextStatus = existing.status === 'active' ? 'cancelled' : 'active';
    this.db.prepare('UPDATE subscriptions SET status = ? WHERE id = ?').run(nextStatus, id);
    return this.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
  }

  applyMigration(sqlText, description, spriteId = this.spriteId) {
    const now = new Date().toISOString();
    try {
      this.db.exec(sqlText);
      this.db.prepare(
        'INSERT INTO migration_history (created_at, sprite_id, description, sql_text, status) VALUES (?, ?, ?, ?, ?)'
      ).run(now, spriteId, description, sqlText, 'applied');
      return { ok: true, description, sqlText };
    } catch (err) {
      this.db.prepare(
        'INSERT INTO migration_history (created_at, sprite_id, description, sql_text, status) VALUES (?, ?, ?, ?, ?)'
      ).run(now, spriteId, `${description} (FAILED: ${err.message})`, sqlText, 'failed');
      return { ok: false, error: err.message, sqlText };
    }
  }

  getSchemaSummary() {
    const tables = this.db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).all();
    const schema = {};
    for (const t of tables) {
      const cols = this.db.prepare(`PRAGMA table_info(${t.name})`).all();
      schema[t.name] = cols.map((c) => `${c.name}:${c.type}`);
    }
    return schema;
  }

  getState() {
    const budgets = this.listBudgets();
    const subscriptions = this.listSubscriptions();
    const transactions = this.listTransactions();
    const config = this.getConfigMap();
    const migrations = this.listMigrations();
    const schema = this.getSchemaSummary();

    const activeSubs = subscriptions.filter((s) => s.status === 'active');
    const monthlySubsTotal = activeSubs.reduce((sum, s) => sum + Number(s.amount), 0);
    const transactionsTotal = transactions.reduce((sum, t) => sum + Number(t.amount), 0);
    const totalSpend = Number((monthlySubsTotal + transactionsTotal).toFixed(2));
    const totalBudget = budgets.reduce((sum, b) => sum + Number(b.monthly_limit), 0);

    const zombieSubs = activeSubs.filter((s) => Number(s.last_used_days_ago) >= 30);
    const potentialYearlySavings = Number(
      (zombieSubs.reduce((sum, s) => sum + Number(s.amount), 0) * 12).toFixed(2)
    );

    const spendByCategory = {};
    for (const b of budgets) spendByCategory[b.category] = 0;
    for (const t of transactions) {
      spendByCategory[t.category] = (spendByCategory[t.category] || 0) + Number(t.amount);
    }
    for (const s of activeSubs) {
      spendByCategory[s.category] = (spendByCategory[s.category] || 0) + Number(s.amount);
    }

    const categoryBreakdown = budgets.map((b) => {
      const spent = Number((spendByCategory[b.category] || 0).toFixed(2));
      const pct = Math.round((spent / Math.max(1, b.monthly_limit)) * 100);
      return {
        category: b.category,
        limit: b.monthly_limit,
        spent,
        pct,
        overBudget: spent > b.monthly_limit
      };
    });

    // Check if any dynamic tables/columns were added by migrations
    let extraSavingsGoals = [];
    try {
      extraSavingsGoals = this.db.prepare('SELECT * FROM savings_goals ORDER BY id DESC').all();
    } catch {
      // table not created yet
    }

    return {
      spriteId: this.spriteId,
      dbPath: this.dbPath,
      config,
      metrics: {
        totalSpend,
        totalBudget,
        remaining: Number((totalBudget - totalSpend).toFixed(2)),
        monthlySubsTotal: Number(monthlySubsTotal.toFixed(2)),
        transactionsTotal: Number(transactionsTotal.toFixed(2)),
        activeSubsCount: activeSubs.length,
        zombieSubsCount: zombieSubs.length,
        potentialYearlySavings
      },
      categoryBreakdown,
      subscriptions,
      transactions,
      extraSavingsGoals,
      migrations,
      schema
    };
  }

  close() {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }
}
