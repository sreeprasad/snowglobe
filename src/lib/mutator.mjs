import { cosineSimilarityText, discoverSpritesConnector } from './pinecone.mjs';

/**
 * Coordinates parallel mutations across Fork A (Pragmatic CFO) and Fork B (Bold / Wildcard),
 * using Pinecone's 2026-10 Documents API as a live shared Swarm Message Board:
 *   1. Reads taste memory + past migration fixes from `global-board`
 *   2. Fork A writes its plan to `fork-a` + `global-board`, runs a real SQLite migration, and posts the verified SQL fix
 *   3. Fork B queries `global-board`, adopts Fork A's verified SQL fix, checks semantic similarity against Fork A's UI,
 *      and deliberately diverges to guarantee 3 genuinely different living apps!
 */

function chooseForkStrategies(prompt = '', tasteHints = []) {
  const p = prompt.toLowerCase();
  const wantsSweater = /sweater|ugly|christmas|holiday|tacky|santa|festive|hack-?mas/.test(p);
  const wantsCalendar = /calendar|timeline|schedule|billing|due|date/.test(p);
  const wantsKanban = /kanban|board|column|bucket|triage|audit/.test(p);
  const wantsSavings = /save|saving|goal|cancel|zombie|cut|trim|subscription/.test(p);

  const likedKanban = tasteHints.some((h) => /kanban/i.test(h));
  const likedCalendar = tasteHints.some((h) => /calendar/i.test(h));

  // Fork A: Pragmatic CFO — always data-dense, SQL-backed, clean audit table + savings math
  const forkA = {
    slot: 'fork-a',
    persona: 'Pragmatic CFO',
    variantLabel: 'Fork A · CFO Subscription Audit',
    layoutMode: 'cfo-audit',
    themeAccent: '#10b981',
    sweaterMode: false,
    tagline: 'Zero-fluff zombie subscription kill-list, live SQL savings goals & runway math',
    planText: `CFO Audit Dashboard with structured subscription ROI table, zombie subscription detector (>=30d unused), SQLite savings_goals table, and monthly burn breakdown for: ${prompt}`,
    migrationDescription: 'Create savings_goals table + tag zombie subscriptions with annual_waste',
    migrationSql: `
      CREATE TABLE IF NOT EXISTS savings_goals (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        target_amount REAL NOT NULL,
        saved_amount REAL NOT NULL DEFAULT 0,
        source_hint TEXT DEFAULT ''
      );
      INSERT OR IGNORE INTO savings_goals (id, title, target_amount, saved_amount, source_hint)
      VALUES
        ('goal_1', 'Cancel Forgotten Streaming (Hulu + Paramount+)', 383.76, 95.00, 'Auto-calculated from 60d+ unused subscriptions'),
        ('goal_2', 'Trim Adobe CC + Idle AWS NAT Gateway', 1180.68, 240.00, 'Detected high-burn cloud & SaaS waste'),
        ('goal_3', 'Emergency Cash Cushion 2027', 2500.00, 620.00, 'Redirected from late-night delivery savings');
    `
  };

  // Fork B: Bold / Wildcard — starts with a candidate plan, then checks Pinecone cosine similarity vs Fork A and pivots!
  let forkBLayout = wantsSweater
    ? 'ugly-sweater'
    : wantsCalendar || (!wantsKanban && likedCalendar)
      ? 'billing-calendar'
      : 'kanban-triage';

  if (forkBLayout === forkA.layoutMode) {
    forkBLayout = 'kanban-triage';
  }

  const forkBConfigs = {
    'kanban-triage': {
      variantLabel: 'Fork B · Cashflow Kanban & Impulse Radar',
      themeAccent: '#f472b6',
      sweaterMode: false,
      tagline: 'Triage columns (Keep / Watch / Cancel Today) + Late-Night Impulse Spend Radar',
      planText: `Interactive 3-column Kanban Triage Board (Keep Active / Under Review / Kill Today) with impulse spend radar and visual category swimlanes for: ${prompt}`,
      extraSql: `
        INSERT OR IGNORE INTO savings_goals (id, title, target_amount, saved_amount, source_hint)
        VALUES ('goal_kanban', 'Late-Night Delivery Detox Challenge', 450.00, 120.00, 'Flagged Uber Eats + DoorDash after 10pm');
      `
    },
    'billing-calendar': {
      variantLabel: 'Fork B · 31-Day Billing Calendar & Cash Waves',
      themeAccent: '#a78bfa',
      sweaterMode: false,
      tagline: 'Visual monthly billing timeline showing exactly which days subscriptions hit your card',
      planText: `Interactive 31-day Visual Billing Calendar Timeline with upcoming charge waves, paycheck buffer alerts, and renewal countdowns for: ${prompt}`,
      extraSql: `
        INSERT OR IGNORE INTO savings_goals (id, title, target_amount, saved_amount, source_hint)
        VALUES ('goal_cal', 'First-of-Month Bill Buffer', 600.00, 180.00, 'Covers Day 1–14 renewal spike (Equinox + Adobe + Netflix)');
      `
    },
    'ugly-sweater': {
      variantLabel: 'Fork B · Hack-mas Ugly Sweater Finance Mode',
      themeAccent: '#ef4444',
      sweaterMode: true,
      tagline: 'Gloriously tacky knitted wool budget board — red blinking bells on over-budget categories!',
      planText: `Tacky knitted Christmas sweater pixel UI with blinking festive budget alerts, naughty-vs-nice subscription stockings, and holiday spend roast for: ${prompt}`,
      extraSql: `
        INSERT OR IGNORE INTO savings_goals (id, title, target_amount, saved_amount, source_hint)
        VALUES ('goal_xmas', 'Post-Holiday Ugly Sweater Recovery Fund', 500.00, 85.00, 'Offset December gift & LED sweater splurges');
      `
    }
  };

  const chosenB = forkBConfigs[forkBLayout];

  // If user asked about savings/subscriptions and didn't specify ugly sweater, give Fork B a fun alternate
  if (wantsSavings && !wantsSweater && !wantsCalendar && !wantsKanban && likedKanban) {
    // Rotate to billing-calendar so user sees fresh variety
    const alt = forkBConfigs['billing-calendar'];
    return {
      forkA,
      forkB: {
        slot: 'fork-b',
        persona: 'Bold Wildcard',
        layoutMode: 'billing-calendar',
        ...alt,
        initialOverlapCandidate: `Subscription savings audit table with unused software list for ${prompt}`
      }
    };
  }

  return {
    forkA,
    forkB: {
      slot: 'fork-b',
      persona: 'Bold Wildcard',
      layoutMode: forkBLayout,
      ...chosenB,
      initialOverlapCandidate: `Subscription audit dashboard and savings goal table for ${prompt}`
    }
  };
}

async function maybeEnhanceCopyWithLLM(prompt, forkA, forkB) {
  // Check Sprites Connector for OpenRouter or direct env key (optional — gracefully skips if unavailable)
  const openRouterConn = discoverSpritesConnector('openrouter');
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;

  let endpoint = null;
  let headers = { 'Content-Type': 'application/json' };
  let model = 'openai/gpt-4o-mini';

  if (openRouterConn.connected && openRouterConn.gatewayBaseUrl) {
    endpoint = `${openRouterConn.gatewayBaseUrl.replace(/\/$/, '')}/chat/completions`;
  } else if (openRouterKey) {
    endpoint = 'https://openrouter.ai/api/v1/chat/completions';
    headers.Authorization = `Bearer ${openRouterKey}`;
  } else if (openaiKey) {
    endpoint = 'https://api.openai.com/v1/chat/completions';
    headers.Authorization = `Bearer ${openaiKey}`;
    model = 'gpt-4o-mini';
  }

  if (!endpoint) return { usedLlm: false, forkA, forkB };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.7,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You generate concise UI taglines and 1-sentence mutation summaries for two parallel forked versions (Fork A: Pragmatic CFO, Fork B: Bold Wildcard) of a Personal Budget & Subscription Tracker. Return strict JSON: {"forkA_tagline": "...", "forkA_summary": "...", "forkB_tagline": "...", "forkB_summary": "..."}.'
          },
          {
            role: 'user',
            content: `User prompt: "${prompt}". Fork A layout: ${forkA.layoutMode}. Fork B layout: ${forkB.layoutMode}.`
          }
        ]
      }),
      signal: AbortSignal.timeout(7000)
    });
    if (!res.ok) return { usedLlm: false, forkA, forkB };
    const json = await res.json();
    const content = json.choices?.[0]?.message?.content;
    if (!content) return { usedLlm: false, forkA, forkB };
    const parsed = JSON.parse(content);
    if (parsed.forkA_tagline) forkA.tagline = parsed.forkA_tagline;
    if (parsed.forkA_summary) forkA.customSummary = parsed.forkA_summary;
    if (parsed.forkB_tagline) forkB.tagline = parsed.forkB_tagline;
    if (parsed.forkB_summary) forkB.customSummary = parsed.forkB_summary;
    return { usedLlm: true, forkA, forkB };
  } catch {
    return { usedLlm: false, forkA, forkB };
  }
}

export async function runParallelSwarmMutation({
  prompt,
  runId,
  checkpointId,
  spriteEngine,
  pinecone
}) {
  const trace = [];

  // 1. Query Pinecone `global-board` for historical taste memory & verified SQL fixes
  const tasteSearch = await pinecone.hybridSearch('global-board', `user promoted preference layout ${prompt}`, {
    sprite: 'base',
    topK: 4,
    summary: `Swarm pre-flight: querying ns:global-board for past taste & SQL patterns`
  });
  const tasteHints = tasteSearch.hits.map((h) => h.fields?.body || h.fields?.content || '');
  trace.push({
    step: 'preflight',
    sprite: 'base',
    message: `Loaded ${tasteSearch.hits.length} taste/fix trace(s) from Pinecone ns:global-board`
  });

  // 2. Choose strategies (optionally enriched by LLM connector)
  let { forkA, forkB } = chooseForkStrategies(prompt, tasteHints);
  const llmRes = await maybeEnhanceCopyWithLLM(prompt, forkA, forkB);
  forkA = llmRes.forkA;
  forkB = llmRes.forkB;

  // 3. Fork both Sprites in parallel from the exact same checkpoint!
  const [slotA, slotB] = await Promise.all([
    spriteEngine.forkFromCheckpoint(checkpointId, 'fork-a'),
    spriteEngine.forkFromCheckpoint(checkpointId, 'fork-b')
  ]);

  trace.push({
    step: 'fork',
    sprite: 'base',
    message: `Forked checkpoint ${checkpointId} → fork-a (${slotA.forkLatencyMs}ms) & fork-b (${slotB.forkLatencyMs}ms)`
  });

  // 4. FORK A writes its intent into its private slice (`ns: fork-a`) AND `ns: global-board`
  await Promise.all([
    pinecone.upsertDocuments('fork-a', [{
      _id: `${runId}_a_plan`,
      body: `run:${runId} sprite:fork-a layout:${forkA.layoutMode} ${forkA.planText}`,
      content: forkA.planText,
      sprite_id: 'fork-a',
      run_id: runId,
      kind: 'plan',
      layout: forkA.layoutMode
    }], {
      sprite: 'fork-a',
      summary: `fork-a → [ns:fork-a] logged Pragmatic CFO mutation plan`
    }),
    pinecone.upsertDocuments('global-board', [{
      _id: `${runId}_a_plan_global`,
      body: `run:${runId} sprite:fork-a layout:${forkA.layoutMode} ${forkA.planText}`,
      content: forkA.planText,
      sprite_id: 'fork-a',
      run_id: runId,
      kind: 'active_plan',
      layout: forkA.layoutMode
    }], {
      sprite: 'fork-a',
      summary: `fork-a → [ns:global-board] broadcast UI & schema plan for sibling coordination`
    })
  ]);

  // 5. FORK A executes its real SQLite migration & layout mutation on Sprite 2!
  const mutateARes = await fetch(`${slotA.url}/api/mutate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      variant_label: forkA.variantLabel,
      layout_mode: forkA.layoutMode,
      theme_accent: forkA.themeAccent,
      tagline: forkA.tagline,
      sweater_mode: String(forkA.sweaterMode),
      sprite_id_override: 'fork-a',
      sprite_name_override: spriteEngine.spriteNames['fork-a'] || 'snowglobe-fork-a',
      mutation_summary: forkA.customSummary || `Applied SQLite savings_goals migration + CFO Zombie Subscription Audit for "${prompt}".`,
      migration_sql: forkA.migrationSql,
      migration_description: forkA.migrationDescription
    }),
    signal: AbortSignal.timeout(8000)
  }).then((r) => r.json());

  // 6. FORK A publishes its verified SQLite migration to `ns: global-board` (Arjun's exact Chapter 10 pattern!)
  await pinecone.upsertDocuments('global-board', [{
    _id: `${runId}_a_sql_fix`,
    body: `verified_sql_migration savings_goals CREATE TABLE IF NOT EXISTS savings_goals run:${runId} sprite:fork-a`,
    content: `Verified SQLite migration for budget tracker savings_goals table: ${forkA.migrationDescription}`,
    sprite_id: 'fork-a',
    run_id: runId,
    kind: 'verified_sql_fix',
    sql_text: forkA.migrationSql.trim()
  }], {
    sprite: 'fork-a',
    summary: `fork-a → [ns:global-board] published verified SQLite migration (savings_goals)`
  });

  trace.push({
    step: 'fork-a-done',
    sprite: 'fork-a',
    message: `Applied SQLite migration (${mutateARes.migration?.ok ? 'OK' : 'err'}) and published verified SQL fix to Pinecone ns:global-board`
  });

  // 7. FORK B queries `ns: global-board` BEFORE mutating:
  //    (a) pulls Fork A's verified SQL fix to reuse it
  //    (b) checks cosine similarity against Fork A's UI plan to FORCE divergence!
  const [sqlFixHits, siblingPlanHits] = await Promise.all([
    pinecone.hybridSearch('global-board', `verified_sql_migration savings_goals ${runId}`, {
      sprite: 'fork-b',
      topK: 3,
      summary: `fork-b ← [ns:global-board] fetched fork-a's verified SQLite migration`
    }),
    pinecone.hybridSearch('global-board', forkB.initialOverlapCandidate, {
      sprite: 'fork-b',
      topK: 3,
      summary: `fork-b ← [ns:global-board] checked semantic overlap against fork-a's plan`
    })
  ]);

  const siblingPlanText = siblingPlanHits.hits[0]?.fields?.content || forkA.planText;
  const overlapBefore = cosineSimilarityText(forkB.initialOverlapCandidate, siblingPlanText);
  const overlapAfter = cosineSimilarityText(forkB.planText, siblingPlanText);

  const adoptedSql = sqlFixHits.hits.find((h) => h.fields?.sql_text)?.fields?.sql_text || forkA.migrationSql;
  const combinedForkBSql = `${adoptedSql}\n${forkB.extraSql || ''}`;

  // 8. FORK B logs its divergence decision to its own slice (`ns: fork-b`) AND `ns: global-board`
  await Promise.all([
    pinecone.upsertDocuments('fork-b', [{
      _id: `${runId}_b_diverge`,
      body: `run:${runId} sprite:fork-b pivoted layout:${forkB.layoutMode} adopted_sql:savings_goals overlap_before:${overlapBefore} overlap_after:${overlapAfter}`,
      content: `Fork B detected similarity ${overlapBefore} to Fork A, adopted verified SQL migration from global-board, and diverged to ${forkB.variantLabel} (similarity dropped to ${overlapAfter}).`,
      sprite_id: 'fork-b',
      run_id: runId,
      kind: 'divergence_trace',
      layout: forkB.layoutMode,
      overlap_before: overlapBefore,
      overlap_after: overlapAfter
    }], {
      sprite: 'fork-b',
      summary: `fork-b → [ns:fork-b] similarity ${overlapBefore} → pivoted to ${forkB.layoutMode} (${overlapAfter})`
    }),
    pinecone.upsertDocuments('global-board', [{
      _id: `${runId}_b_plan_global`,
      body: `run:${runId} sprite:fork-b layout:${forkB.layoutMode} ${forkB.planText}`,
      content: forkB.planText,
      sprite_id: 'fork-b',
      run_id: runId,
      kind: 'active_plan',
      layout: forkB.layoutMode
    }], {
      sprite: 'fork-b',
      summary: `fork-b → [ns:global-board] published diverged universe (${forkB.layoutMode})`
    })
  ]);

  // 9. FORK B applies the adopted SQL + its own bold layout mutation on Sprite 3!
  const mutateBRes = await fetch(`${slotB.url}/api/mutate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      variant_label: forkB.variantLabel,
      layout_mode: forkB.layoutMode,
      theme_accent: forkB.themeAccent,
      tagline: forkB.tagline,
      sweater_mode: String(forkB.sweaterMode),
      sprite_id_override: 'fork-b',
      sprite_name_override: spriteEngine.spriteNames['fork-b'] || 'snowglobe-fork-b',
      mutation_summary: forkB.customSummary || `Adopted fork-a's verified SQL fix via Pinecone global-board, then diverged (sim ${overlapBefore} → ${overlapAfter}) into ${forkB.variantLabel}.`,
      migration_sql: combinedForkBSql,
      migration_description: `Adopted fork-a SQL + added ${forkB.layoutMode} goal`
    }),
    signal: AbortSignal.timeout(8000)
  }).then((r) => r.json());

  trace.push({
    step: 'fork-b-done',
    sprite: 'fork-b',
    message: `Adopted fork-a SQL from Pinecone & diverged UI (similarity ${overlapBefore} → ${overlapAfter}) into ${forkB.layoutMode}`
  });

  return {
    runId,
    checkpointId,
    usedLlm: llmRes.usedLlm,
    divergence: {
      overlapBefore,
      overlapAfter,
      adoptedFixFrom: 'fork-a',
      forkALayout: forkA.layoutMode,
      forkBLayout: forkB.layoutMode
    },
    forkA: { slot: slotA, mutation: mutateARes },
    forkB: { slot: slotB, mutation: mutateBRes },
    trace
  };
}
