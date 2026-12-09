import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, mkdirSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseChecklist } from '../lib/progress.mjs';
import { createPricingStore, estimateCost, parseOfficialPricing, parsePartnerPricing } from '../lib/pricing.mjs';
import { createQuotaTracker } from '../lib/quota.mjs';
import { calibrateModelCaps } from '../lib/quota-calibration.mjs';
import { createSafetyLogScanner } from '../lib/safety-log.mjs';
import { requestEvents, usageDashboard } from '../lib/analytics.mjs';
import { classifyCheckpoint, readDatabase, readFirstTranscriptStepIndex } from '../lib/database.mjs';
import { annotateCacheAnomalies, requestQuotaPoolKey, summarizeRequests } from '../lib/dashboard.mjs';
import { fields, string as protoString } from '../lib/protobuf.mjs';
test('buffered provider responses use whole-request timing while streamed responses use pure decode timing',()=>{
 const events=requestEvents({generations:[
  {requestId:'same-id',stepIndices:[8],modelName:'model',inputTokens:100,cacheReadTokens:0,outputTokens:1000,thinkingTokens:800,responseTokens:200,ttftMs:9990,streamingMs:10},
  {requestId:'streamed-id',stepIndices:[9],modelName:'Gemini 4 Neon (High)',inputTokens:226000,cacheReadTokens:0,outputTokens:456,thinkingTokens:120,responseTokens:336,ttftMs:9740,streamingMs:2520}
 ],times:new Map([[8,{createdMs:1000}],[9,{createdMs:2000}]])},'source');
 assert.equal(events[0].tps,100);assert.equal(events[0].e2eTps,100);assert.equal(events[0].durationMs,10000);assert.equal(events[0].timestampMs,1000);assert.equal(events[0].id,'same-id');
 assert.equal(events[1].tps,181);assert.equal(events[1].e2eTps,37.2);assert.equal(events[1].durationMs,12260);assert.equal(events[1].effectiveGenMs,2520);
});
test('non-streamed replies with a short tail do not inflate tok/s or peak speed',()=>{
 const events=requestEvents({generations:[
  // Buffered reply: 9.7s wait, then 180 tokens dumped in a 250ms tail (old logic: 720 tok/s)
  {requestId:'tail',stepIndices:[],modelName:'m',inputTokens:10,cacheReadTokens:0,outputTokens:180,ttftMs:9750,streamingMs:250},
  // Short-but-real-looking window that still decodes implausibly fast (old logic: 900 tok/s)
  {requestId:'fast',stepIndices:[],modelName:'m',inputTokens:10,cacheReadTokens:0,outputTokens:900,ttftMs:9000,streamingMs:1000}
 ],times:new Map()},'source');
 assert.equal(events[0].effectiveGenMs,10000);assert.equal(events[0].tps,18);
 assert.equal(events[1].effectiveGenMs,10000);assert.equal(events[1].tps,90);
 assert.ok(events.every(e=>e.tps<=500));
});
test('progress counts leaf tasks without counting headings twice',()=>{
 const tasks=parseChecklist('- [ ] Parent\n  - [x] First\n  - [/] Active\n- [ ] Later');
 assert.deepEqual(tasks,[{title:'First',status:'complete'},{title:'Active',status:'running'},{title:'Later',status:'pending'}]);
 assert.deepEqual(parseChecklist('No plan recorded'),[]);
});
test('official price parsing selects standard rates and applies dated prices without pricing unknown models',()=>{
 const rates=parseOfficialPricing('## Gemini 4 Argon {% id="gemini-4-argon" %}\n{% tab title="Standard" %}\n* Input price\n* Not available\n* $2.00 through November 30, 2026.\n$4.00 starting December 1, 2026.\n---\n* Output price (including thinking tokens)\n* Not available\n* $10.00\n$20.00 starting December 1, 2026.\n---\n* Context caching price\n* Not available\n* $0.10\n$0.20 starting December 1, 2026.\n---\n{% /tab %}\n{% tab title="Batch" %}\n* Input price\n* $1.00');
 assert.equal(rates.length,1);const request={model:'Gemini 4 Argon (High)',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:Date.parse('2026-11-11')};
 assert.equal(estimateCost(request,rates),12.1);assert.equal(estimateCost({...request,timestampMs:Date.parse('2026-12-02')},rates),24.2);
 assert.equal(estimateCost({...request,model:'unpriced-model'},rates),null);
 const dir=mkdtempSync(join(tmpdir(),'agy-price-'));try{
  const store=createPricingStore(dir),neon=store.get().rates.find(r=>r.model==='gemini-4-neon');
  assert.deepEqual({input:neon.input,output:neon.output,cache:neon.cache},{input:3,output:15,cache:.15});
  assert.equal(estimateCost({model:'Gemini 4 Neon (XHigh)',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:Date.parse('2026-11-19')},store.get().rates),18.15);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('quota estimates require quota consumption and local priced requests in the same reset window',()=>{
 const dir=mkdtempSync(join(tmpdir(),'agy-quota-'));try{
 const tracker=createQuotaTracker(dir),rates=[{model:'gemini-4-argon',input:2,cache:.1,output:10}];
 const groups=fraction=>[{buckets:[{bucketId:'gemini-5h',remainingFraction:fraction,resetTimeMs:100000}]}];
 assert.equal(tracker.observe(groups(1),[],rates,1000).estimates[0].estimateUsd,null);
 const requests=[2000,3000,4000].map(timestampMs=>({model:'Gemini 4 Argon',timestampMs,inputTokens:10000,cacheReadTokens:0,outputTokens:0}));
 const result=tracker.observe(groups(.98),requests,rates,5000).estimates[0];assert.ok(Math.abs(result.estimateUsd-3)<1e-9);assert.equal(result.confidence,'low');assert.ok(Math.abs(result.estimateTokens-1500000)<1e-6);assert.ok(Math.abs(result.remainingTokens-1470000)<1e-6);
 assert.equal(tracker.observe([{buckets:[{bucketId:'gemini-5h',remainingFraction:.97,resetTimeMs:200000}]}],requests,rates,6000).estimates[0].estimateUsd,null);
 for(let i=0;i<120;i++)tracker.observe([{buckets:[{bucketId:'3p-5h',remainingFraction:1,resetTimeMs:300000+i*1000},{bucketId:'3p-weekly',remainingFraction:1,resetTimeMs:900000+i*1000}]}],requests,rates,6000+i*10);
 const moreRequests=[...requests,[6100,6200,6300].map(t=>({model:'Gemini 4 Argon',timestampMs:t,durationMs:1500,inputTokens:10000,cacheReadTokens:0,outputTokens:0}))].flat();
 const kept=tracker.observe([{buckets:[{bucketId:'gemini-5h',remainingFraction:.95,resetTimeMs:200000}]}],moreRequests,rates,8000).estimates[0];
 assert.ok(Math.abs(kept.estimateUsd-1.2)<1e-9);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('quota tracker computes full-cycle 100% quota from resetTimeMs minus window duration without prior samples',()=>{
 const dir=mkdtempSync(join(tmpdir(),'agy-quota-cycle-'));try{
 const tracker=createQuotaTracker(dir),rates=[{model:'gemini-4-carbon',input:2,cache:.1,output:10}];
 const resetTimeMs=Date.parse('2026-11-18T22:30:00Z');
 const startMs=resetTimeMs-5*3600*1000;
 const requests=[
   {model:'Gemini 4 Carbon (High)',timestampMs:startMs-5000,durationMs:1000,inputTokens:900000,cacheReadTokens:0,outputTokens:0},
   {model:'Gemini 4 Carbon (High)',timestampMs:startMs-500,durationMs:1200,inputTokens:50000,cacheReadTokens:0,outputTokens:0},
   {model:'Gemini 4 Carbon (High)',timestampMs:startMs+3000,durationMs:500,inputTokens:50000,cacheReadTokens:0,outputTokens:0},
   {model:'Gemini 4 Carbon (High)',timestampMs:startMs+6000,durationMs:500,inputTokens:50000,cacheReadTokens:0,outputTokens:0}
 ];
 const est=tracker.observe([{buckets:[{bucketId:'gemini-5h',window:'5h',remainingFraction:.99,resetTimeMs}]}],requests,rates,startMs+10000).estimates[0];
 assert.ok(Math.abs(est.estimateUsd-30)<1e-9);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('request cache hit rate counts cached tokens within total input, not output',()=>{
 const events=requestEvents({generations:[{stepIndices:[],modelName:'Gemini',inputTokens:25,cacheReadTokens:75,outputTokens:1000},{stepIndices:[],modelName:'Gemini',inputTokens:0,cacheReadTokens:0,outputTokens:0}],times:new Map()},'source');
 assert.equal(events[0].cacheHitPercent,75);assert.equal(events[1].cacheHitPercent,null);
});

test('Orchestrator planner and execution requests price by underlying model and count toward Gemini quota',()=>{
 const dir=mkdtempSync(join(tmpdir(),'agy-orch-price-'));try{
  const rates=createPricingStore(dir).get().rates;
  const ts=Date.parse('2026-11-20T05:00:00Z');
  assert.equal(estimateCost({model:'Orchestrator (Neon)',role:'planner',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),18.15);
  assert.equal(estimateCost({model:'Orchestrator (Neon)',role:'execution',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),9.075);
  assert.equal(estimateCost({model:'Gemini 4 Hydrogen (High)',role:'execution',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),9.075);
  assert.equal(estimateCost({model:'Orchestrator (Carbon)',role:'planner',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),12.1);
  assert.equal(estimateCost({model:'Orchestrator (Argon)',role:'planner',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),12.1);
  assert.equal(estimateCost({model:'Orchestrator Gemini 4 Neon Extra High',role:'planner',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),18.15);
  assert.equal(estimateCost({model:'Orchestrator (Claude Opus 5.5)',role:'planner',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),24.2);
  assert.equal(estimateCost({model:'Claude Opus 5.5 (Orchestrator)',role:'planner',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),24.2);
  assert.equal(estimateCost({model:'Claude Sonnet 5.5 (Orchestrator)',role:'execution',inputTokens:1e6,cacheReadTokens:1e6,outputTokens:1e6,timestampMs:ts},rates),12.1);

  const tracker=createQuotaTracker(dir);
  const resetTimeMs=ts+4*3600*1000;
  const reqs=[
   {model:'Orchestrator (Neon)',role:'planner',timestampMs:ts-2000,durationMs:500,inputTokens:100000,cacheReadTokens:0,outputTokens:0},
   {model:'Gemini 4 Hydrogen (High)',role:'execution',timestampMs:ts-1500,durationMs:500,inputTokens:200000,cacheReadTokens:0,outputTokens:0},
   {model:'Orchestrator (Neon)',role:'planner',timestampMs:ts-1000,durationMs:500,inputTokens:100000,cacheReadTokens:0,outputTokens:0},
   {model:'Orchestrator (Claude Opus 5.5)',role:'planner',timestampMs:ts-900,durationMs:500,inputTokens:100000,cacheReadTokens:0,outputTokens:0},
   {model:'Claude Opus 5.5 (Orchestrator)',role:'planner',timestampMs:ts-800,durationMs:500,inputTokens:100000,cacheReadTokens:0,outputTokens:0},
   {model:'Claude Sonnet 5.5 (Orchestrator)',role:'execution',timestampMs:ts-700,durationMs:500,inputTokens:200000,cacheReadTokens:0,outputTokens:0}
  ];
  // Gemini: 0.3 + 0.3 + 0.3 = $0.90 across 3% => $30; Claude: 0.4 + 0.4 + 0.4 = $1.20 across 3% => $40
  const res=tracker.observe([
   {buckets:[{bucketId:'gemini-5h',window:'5h',remainingFraction:.97,resetTimeMs},{bucketId:'claude-5h',window:'5h',remainingFraction:.97,resetTimeMs}]}
  ],reqs,rates,ts).estimates;
  assert.ok(Math.abs(res[0].estimateUsd-30)<1e-9);
  assert.ok(Math.abs(res[1].estimateUsd-40)<1e-9);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('parsePartnerPricing dynamically parses Antigravity Claude Opus/Sonnet 5+ models and excludes Haiku, Fable, and legacy 4.x rows',()=>{
  const html=`
    <nav><a href="#opus">Opus 5.5</a><a href="#future">Claude Opus 6</a></nav>
    <table>
      <tbody>
        <tr><td id="opus">Opus 5.5</td><td>Input</td><td>$4.00</td><td></td></tr>
        <tr><td></td><td>Output</td><td>$20.00</td><td>$20.00</td></tr>
        <tr><td></td><td>Batch Cache Hit</td><td>$0.10</td><td></td></tr>
        <tr><td></td><td>Cache Hit</td><td>$0.20</td><td>$0.20</td></tr>
        <tr><td></td><td>5m Cache Write</td><td>$5.00</td><td>$5.00</td></tr>
        <tr><td>Sonnet 5.5</td><td>Input</td><td>$2.00</td><td>$2.00</td></tr>
        <tr><td></td><td>Output</td><td>$10.00</td><td>$10.00</td></tr>
        <tr><td></td><td>Cache Hit</td><td>$0.10</td><td>$0.10</td></tr>
        <tr><td></td><td>5m Cache Write</td><td>$2.50</td><td>$2.50</td></tr>
        <tr><td>Claude Haiku 5.5</td><td>Input</td><td>$0.10</td><td>$0.50</td></tr>
        <tr><td></td><td>Output</td><td>$0.50</td><td>$2.50</td></tr>
        <tr><td></td><td>Cache Hit</td><td>$0.01</td><td>$0.05</td></tr>
        <tr><td>Claude Fable 5.2</td><td>Input</td><td>$8.00</td><td>$8.00</td></tr>
        <tr><td></td><td>Output</td><td>$40.00</td><td>$40.00</td></tr>
        <tr><td></td><td>Cache Hit</td><td>$0.20</td><td>$0.20</td></tr>
        <tr><td>Claude Opus 4.8</td><td>Input</td><td>$5.00</td><td>$5.00</td></tr>
        <tr><td></td><td>Output</td><td>$25.00</td><td>$25.00</td></tr>
        <tr><td></td><td>Cache Hit</td><td>$0.50</td><td>$0.50</td></tr>
      </tbody>
    </table>
    <h3 id="future">Claude Opus 6</h3>
    <table><tr><td>Input $6.00</td><td>Output $30.00</td><td>Cache Read $0.30</td></tr></table>
  `;
  const rates=parsePartnerPricing(html,'2026-11-21');
  assert.deepEqual(rates.map(r=>r.model),['claude-opus-5-5','claude-sonnet-5-5','claude-haiku-5-5','claude-fable-5-2','claude-opus-4-8','claude-opus-6']);
  assert.equal(rates[0].input,4);assert.equal(rates[0].output,20);assert.equal(rates[0].cache,0.2);assert.equal(rates[0].cacheWrite,5);
  assert.equal(rates[1].input,2);assert.equal(rates[1].cache,0.1);assert.equal(rates[1].cacheWrite,2.5);
  assert.equal(rates[5].input,6);assert.equal(rates[5].cache,0.3);assert.equal(rates[5].cacheWrite,undefined);
});

test('mid-stream error rows with real tokens bill normally while zero-token errors bill $0 without diluting denominators, and live refresh dynamically overrides snapshot prices', async () => {
  const md = [
    '## Gemini 4 Carbon {% id="gemini-4-carbon" %}',
    '{% tab title="Standard" %}',
    '* Input price\n* Not available\n* $3.50\n---',
    '* Output price\n* Not available\n* $18.00\n---',
    '* Context caching price\n* Not available\n* $0.18\n$1.00 / 1,000,000 tokens per hour (storage price)\n---',
    '{% /tab %}',
    '## Gemini 4 Live {% id="gemini-4-live-test" %}',
    '{% tab title="Standard" %}',
    '* Input price\n* $0.75 (text)\n$3.00 or $0.005/min (audio)\n---',
    '* Output price\n* $4.50 (text)\n$12.00 (audio)\n---',
    '* Context caching price\n* $0.075\n---',
    '{% /tab %}'
  ].join('\n');
  const parsed = parseOfficialPricing(md, '2026-12-04');
  assert.deepEqual(parsed.map(r => r.model), ['gemini-4-carbon']);
  assert.deepEqual({ input: parsed[0].input, output: parsed[0].output, cache: parsed[0].cache }, { input: 3.5, output: 18, cache: 0.18 });

  // Live refresh overrides built-in snapshot prices dynamically when Google changes official rates
  const dynDir = mkdtempSync(join(tmpdir(), 'agy-dyn-price-'));
  try {
    const store = createPricingStore(dynDir, {
      fetcher: async url => ({
        ok: true,
        status: 200,
        text: async () => String(url).includes('partner-models')
          ? '<table><tr><td>Opus 5.5</td><td>Input</td><td>$3.20</td></tr><tr><td></td><td>Output</td><td>$16.00</td></tr><tr><td></td><td>Cache Hit</td><td>$0.16</td></tr></table>'
          : md
      })
    });
    await store.refresh();
    const liveRates = store.get().rates;
    const liveCarbon = liveRates.find(r => r.model === 'gemini-4-carbon');
    const liveOpus = liveRates.find(r => r.model === 'claude-opus-5-5');
    const carbonAt = day => estimateCost({ model: 'Gemini 4 Carbon (High)', inputTokens: 1e6, outputTokens: 0, timestampMs: Date.parse(`${day}T12:00:00Z`) }, liveRates);
    assert.equal(carbonAt('2026-12-09'), 3.5, 'today uses the live price');
    assert.equal(carbonAt('2026-11-30'), 2, 'requests before the known price change keep the old price');
    assert.equal(liveCarbon.until, '2026-12-01');
    assert.deepEqual({ input: liveOpus.input, output: liveOpus.output, cache: liveOpus.cache }, { input: 3.2, output: 16, cache: 0.16 });
  } finally { rmSync(dynDir, { recursive: true, force: true }); }

  // 1) Zero-token pre-stream error -> $0, excluded from summarizeRequests.priced and quota.observe
  // 2) Mid-stream EOF/canceled error WITH streamed tokens -> real USD cost, included in both summarizeRequests and quota.observe
  const carbon4 = [{ model: 'gemini-4-carbon', input: 4, output: 20, cache: 0.2 }];
  const zeroErr = { model: 'Gemini 4 Carbon (High)', timestampMs: 2000, durationMs: 200, status: 'error', error: '429 Too Many Requests', inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
  const streamErr = { model: 'Gemini 4 Carbon (High)', timestampMs: 2500, durationMs: 500, status: 'error', error: 'stream reading error: unexpected EOF', inputTokens: 50_000, cacheReadTokens: 0, outputTokens: 0 };
  assert.equal(estimateCost(zeroErr, carbon4), 0);
  assert.ok(Math.abs(estimateCost(streamErr, carbon4) - 0.2) < 1e-9);
  const ok1 = { model: 'Gemini 4 Carbon (High)', timestampMs: 1500, durationMs: 500, status: 'success', inputTokens: 50_000, cacheReadTokens: 0, outputTokens: 0, costUsd: 0.2 };
  const ok2 = { model: 'Gemini 4 Carbon (High)', timestampMs: 1800, durationMs: 500, status: 'success', inputTokens: 50_000, cacheReadTokens: 0, outputTokens: 0, costUsd: 0.2 };
  const sum = summarizeRequests([ok1, ok2, { ...zeroErr, costUsd: 0 }, { ...streamErr, costUsd: 0.2 }], { start: 1000, end: 5000 });
  assert.ok(Math.abs(sum.cost - 0.6) < 1e-9, 'streamed error cost counts toward total spend');
  assert.equal(sum.priced, 3, 'zero-token error must not dilute priced count while token-bearing error counts');
  assert.equal(sum.errors, 2);

  // Quota tracker includes token-bearing mid-stream errors (matching real quota drop) and skips 0-token errors
  const qDir = mkdtempSync(join(tmpdir(), 'agy-quota-err-'));
  try {
    const tracker = createQuotaTracker(qDir);
    const est = tracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.94, resetTimeMs: 100_000 }] }],
      [ok1, ok2, zeroErr, streamErr],
      carbon4,
      4000,
      'u@example.com'
    ).estimates[0];
    assert.equal(est.observedRequests, 3, 'zero-token error skipped while token-bearing error counts');
    assert.ok(Math.abs(est.observedCostUsd - 0.6) < 1e-9);
    assert.ok(Math.abs(est.estimateUsd - 10) < 1e-9);
  } finally { rmSync(qDir, { recursive: true, force: true }); }

  // Delayed Google quota settlement (local SQLite writes immediately, fraction catches up 5 min later while idle)
  // must neither spike estimateUsd upward before settlement nor false-trigger hadGap on the 5-min catch-up poll.
  const lagDir = mkdtempSync(join(tmpdir(), 'agy-quota-lag-'));
  try {
    const tracker = createQuotaTracker(lagDir);
    const baseTs = 100_000;
    const wkReset = baseTs + 6 * 86400_000;
    const mkCarbon = (id, at, inTok) => ({
      id, model: 'Gemini 4 Carbon (High)', timestampMs: at, durationMs: 200,
      inputTokens: inTok, cacheReadTokens: 0, outputTokens: 0
    });
    // T0: 6 settled requests spending $8.00 total (2M input @ $4/M), weekly fraction drops 1.00 -> 0.99 ($800 cap)
    const settledReqs = Array.from({ length: 6 }, (_, i) => mkCarbon(`s${i}`, baseTs + (i + 1) * 10_000, i < 5 ? 300_000 : 500_000));
    const s0 = tracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.99, resetTimeMs: wkReset }] }],
      settledReqs, carbon4, baseTs + 70_000, 'u@example.com'
    ).estimates[0];
    assert.ok(Math.abs(s0.estimateUsd - 800) < 1e-6);
    assert.equal(s0.hadGap, false);

    // T1 (+2 min): User finishes a $4.00 burst (1M input), SQLite records it immediately, but Google fraction only moved 0.05% (0.9895)
    const burstReqs = [...settledReqs, mkCarbon('b1', baseTs + 180_000, 1_000_000)];
    const s1 = tracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.9895, resetTimeMs: wkReset }] }],
      burstReqs, carbon4, baseTs + 190_000, 'u@example.com'
    ).estimates[0];
    assert.ok(Math.abs(s1.estimateUsd - 800) < 1e-6, `Expected steady $800 before settlement, got ${s1.estimateUsd}`);
    assert.equal(s1.hadGap, false);

    // T2 (+5 min idle, 0 new local requests): Google settles the remaining 0.45% (0.9895 -> 0.985, total $12 / 1.5% = $800)
    const s2 = tracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.985, resetTimeMs: wkReset }] }],
      burstReqs, carbon4, baseTs + 490_000, 'u@example.com'
    ).estimates[0];
    assert.ok(Math.abs(s2.estimateUsd - 800) < 1e-6, `Expected coalesced $800 after settlement, got ${s2.estimateUsd}`);
    assert.equal(s2.hadGap, false);
    assert.equal(s2.observedRequests, 7);
  } finally { rmSync(lagDir, { recursive: true, force: true }); }
});

test('estimateCost prefers exact match then longest prefix and guards missing tokens or NaN rates', () => {
  const rates = [
    { model: 'gemini-2.5-flash', input: 0.3, output: 2.5, cache: 0.03 },
    { model: 'gemini-2.5-flash-lite', input: 0.1, output: 0.4, cache: 0.01 },
    { model: 'broken-rate', input: undefined, output: 1, cache: 0 }
  ];
  assert.ok(Math.abs(estimateCost({ model: 'Gemini 2.5 Flash Lite', inputTokens: 1e6, cacheReadTokens: 0, outputTokens: 1e6 }, rates) - 0.5) < 1e-9);
  assert.ok(Math.abs(estimateCost({ model: 'Gemini 2.5 Flash Lite Preview', inputTokens: 1e6, cacheReadTokens: 0, outputTokens: 1e6 }, rates) - 0.5) < 1e-9);
  assert.ok(Math.abs(estimateCost({ model: 'Gemini 2.5 Flash', inputTokens: 1e6, cacheReadTokens: 0, outputTokens: 1e6 }, rates) - 2.8) < 1e-9);
  // Missing token fields coerce to 0 instead of returning NaN
  const partialCost = estimateCost({ model: 'Gemini 2.5 Flash Lite', inputTokens: 1e6 }, rates);
  assert.equal(partialCost, 0.1);
  // Non-finite rate returns null instead of NaN
  assert.equal(estimateCost({ model: 'broken-rate', inputTokens: 1000, outputTokens: 1000 }, rates), null);
});

test('quota tracker classifies Argon, Gemini, and Claude pools separately, skips unknown models, and bases remote-gap confidence on segDelta', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-pools-'));
  try {
    const tracker = createQuotaTracker(dir);
    const ts = Date.parse('2026-11-20T10:00:00Z');
    const resetTimeMs = ts + 4 * 3600_000;
    const rates = [
      { model: 'gemini-4-argon', input: 2, cache: 0.1, output: 10 },
      { model: 'gemini-4-carbon', input: 2, cache: 0.1, output: 10 },
      { model: 'claude-opus-5-5', input: 4, cache: 0.2, output: 20 },
      { model: 'mystery-model', input: 10, cache: 1, output: 50 }
    ];
    const reqs = [
      // 3 Argon requests: $0.20 each => $0.60 total
      { model: 'Gemini 4 Argon (High)', timestampMs: ts - 5000, durationMs: 200, inputTokens: 100000, cacheReadTokens: 0, outputTokens: 0 },
      { model: 'Orchestrator (Argon)', timestampMs: ts - 4500, durationMs: 200, inputTokens: 100000, cacheReadTokens: 0, outputTokens: 0 },
      { model: 'Gemini 4 Argon (Medium)', timestampMs: ts - 4000, durationMs: 200, inputTokens: 100000, cacheReadTokens: 0, outputTokens: 0 },
      // 3 Gemini requests: $0.40 each => $1.20 total
      { model: 'Gemini 4 Carbon (High)', timestampMs: ts - 3500, durationMs: 200, inputTokens: 200000, cacheReadTokens: 0, outputTokens: 0 },
      { model: 'Gemini 4 Carbon (High)', timestampMs: ts - 3000, durationMs: 200, inputTokens: 200000, cacheReadTokens: 0, outputTokens: 0 },
      { model: 'Orchestrator (Carbon)', timestampMs: ts - 2500, durationMs: 200, inputTokens: 200000, cacheReadTokens: 0, outputTokens: 0 },
      // 3 Claude requests: $0.40 each => $1.20 total
      { model: 'Claude Opus 5.5', timestampMs: ts - 2000, durationMs: 200, inputTokens: 100000, cacheReadTokens: 0, outputTokens: 0 },
      { model: 'Claude Opus 5.5', timestampMs: ts - 1500, durationMs: 200, inputTokens: 100000, cacheReadTokens: 0, outputTokens: 0 },
      { model: 'Claude Opus 5.5', timestampMs: ts - 1000, durationMs: 200, inputTokens: 100000, cacheReadTokens: 0, outputTokens: 0 },
      // Unknown model should be skipped, NOT dumped into Claude or Argon
      { model: 'mystery-model', timestampMs: ts - 500, durationMs: 200, inputTokens: 1000000, cacheReadTokens: 0, outputTokens: 0 }
    ];
    const groups = [
      { displayName: 'Gemini 4 Argon', buckets: [{ bucketId: 'gemini-argon-wtu-weekly', window: 'weekly', remainingFraction: 0.98, resetTimeMs }] },
      { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.96, resetTimeMs }] },
      { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-5h', window: '5h', remainingFraction: 0.97, resetTimeMs }] }
    ];
    const est = tracker.observe(groups, reqs, rates, ts).estimates;
    assert.equal(est[0].observedRequests, 3);
    assert.ok(Math.abs(est[0].estimateUsd - 30) < 1e-9); // $0.60 / 0.02
    assert.equal(est[1].observedRequests, 3);
    assert.ok(Math.abs(est[1].estimateUsd - 30) < 1e-9); // $1.20 / 0.04
    assert.equal(est[2].observedRequests, 3);
    assert.ok(Math.abs(est[2].estimateUsd - 40) < 1e-9); // $1.20 / 0.03

    // Remote gap confidence uses segDelta (0.02 < 0.05 -> low), not total delta (0.22 >= 0.05)
    const gapReset = ts + 6 * 86400_000;
    tracker.observe([{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.80, resetTimeMs: gapReset }] }], [], rates, ts + 1000);
    const localReqs = Array.from({ length: 8 }, (_, i) => ({
      model: 'Gemini 4 Carbon (High)',
      timestampMs: ts + 2000 + i * 1000,
      durationMs: 100,
      inputTokens: 100000,
      cacheReadTokens: 0,
      outputTokens: 0
    }));
    const gapLow = tracker.observe([{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.78, resetTimeMs: gapReset }] }], localReqs, rates, ts + 20000).estimates[0];
    assert.equal(gapLow.observedRequests, 8);
    assert.equal(gapLow.confidence, 'low');
    const moreLocalReqs = [
      ...localReqs,
      { model: 'Gemini 4 Carbon (High)', timestampMs: ts + 25000, durationMs: 100, inputTokens: 100000, cacheReadTokens: 0, outputTokens: 0 }
    ];
    const gapMedium = tracker.observe([{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.74, resetTimeMs: gapReset }] }], moreLocalReqs, rates, ts + 30000).estimates[0];
    assert.equal(gapMedium.confidence, 'medium');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('usageDashboard caches >12 SQLite DBs incrementally even with force:true, prunes deleted DBs, and protobuf avoids copying Buffers', () => {
  const varint = value => { const a = []; let n = BigInt(value); do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; a.push(b); } while (n); return Buffer.from(a); };
  const integer = (n, value) => Buffer.concat([varint(n * 8), varint(value)]);
  const bytes = (n, value) => { const b = Buffer.from(value); return Buffer.concat([varint(n * 8 + 2), varint(b.length), b]); };
  const makeGen = (reqId, modelName, outTokens) => Buffer.concat([
    bytes(1, Buffer.concat([
      bytes(4, Buffer.concat([integer(2, 100), integer(3, outTokens)])),
      bytes(19, modelName),
      bytes(20, Buffer.concat([bytes(1, 'request_id'), bytes(2, reqId)]))
    ])),
    integer(2, 1)
  ]);

  // Protobuf zero-copy subarray when input is already a Buffer
  const rawBuf = makeGen('req-buf', 'Gemini 4 Neon', 42);
  const parsedMap = fields(rawBuf);
  assert.equal(parsedMap.get(1)[0].buffer, rawBuf.buffer);
  assert.equal(protoString(fields(parsedMap.get(1)[0]), 19), 'Gemini 4 Neon');

  const root = mkdtempSync(join(tmpdir(), 'agy-db-cache-'));
  try {
    const convDir = join(root, 'conversations');
    mkdirSync(convDir, { recursive: true });
    const writeConvDb = (id, reqId, outTokens, tsSec) => {
      const dbPath = join(convDir, `${id}.db`);
      const db = new DatabaseSync(dbPath);
      db.exec('CREATE TABLE IF NOT EXISTS gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE IF NOT EXISTS steps(idx INTEGER PRIMARY KEY,metadata BLOB);');
      db.prepare('INSERT OR REPLACE INTO gen_metadata VALUES (?,?)').run(0, makeGen(reqId, 'Gemini 4 Neon', outTokens));
      db.prepare('INSERT OR REPLACE INTO steps VALUES (?,?)').run(1, bytes(1, integer(1, tsSec)));
      db.close();
      return dbPath;
    };

    // Create 16 conversation DBs (exceeding the legacy 12-entry FIFO cap)
    const paths = [];
    for (let i = 0; i < 16; i++) {
      paths.push(writeConvDb(`conv-${i}`, `req-${i}`, 100 + i, 1735689600 + i * 10));
    }
    const first = usageDashboard(root, { force: true });
    assert.equal(first.totalRequests, 16);
    // LRU cache holds all 16 DBs without eviction
    const db0First = readDatabase(root, 'conv-0');
    const db0Second = readDatabase(root, 'conv-0');
    assert.equal(db0First, db0Second);

    // Repeat with force:true — unchanged DBs reuse cached requestEvents objects
    const second = usageDashboard(root, { force: true });
    assert.equal(second.totalRequests, 16);
    assert.equal(second.requests.find(r => r.id === 'req-0'), first.requests.find(r => r.id === 'req-0'));

    // Modify one DB and bump mtime so stamp changes
    writeConvDb('conv-5', 'req-5-updated', 999, 1735699999);
    const future = new Date(Date.now() + 5000);
    utimesSync(paths[5], future, future);
    const third = usageDashboard(root, { force: true });
    assert.equal(third.totalRequests, 16);
    assert.ok(third.requests.some(r => r.id === 'req-5-updated' && r.outputTokens === 999));
    assert.equal(third.requests.find(r => r.id === 'req-0'), first.requests.find(r => r.id === 'req-0'));

    // Delete a DB file — incremental cache prunes its events
    unlinkSync(paths[0]);
    const fourth = usageDashboard(root, { force: true });
    assert.equal(fourth.totalRequests, 15);
    assert.equal(fourth.requests.some(r => r.id === 'req-0'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('pricing refresh goes through the proxy-aware fetcher instead of bare fetch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-pricing-fetch-'));
  try {
    const urls = [];
    const fetcher = async url => { urls.push(String(url)); return { ok: true, status: 200, text: async () => 'no tables here' }; };
    await assert.rejects(createPricingStore(dir, { fetcher }).refresh(), /格式已变化/);
    assert.equal(urls.length, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CHECKPOINT LLM calls count as compaction usage without changing context checkpoints or decode speed', () => {
  const varint = value => { const a = []; let n = BigInt(value); do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; a.push(b); } while (n); return Buffer.from(a); };
  const integer = (n, value) => Buffer.concat([varint(n * 8), varint(value)]);
  const bytes = (n, value) => { const b = Buffer.from(value); return Buffer.concat([varint(n * 8 + 2), varint(b.length), b]); };
  const gen = Buffer.concat([bytes(1, Buffer.concat([bytes(4, Buffer.concat([integer(2, 100), integer(3, 42)])), bytes(19, 'Gemini 4 Neon')])), integer(2, 1)]);
  const usage = (enumValue, input, output, cache, requestId) => Buffer.concat([integer(1, enumValue), integer(2, input), integer(3, output), integer(5, cache), bytes(7, requestId)]);
  const at = sec => bytes(1, integer(1, sec));
  const root = mkdtempSync(join(tmpdir(), 'agy-checkpoint-'));
  try {
    mkdirSync(join(root, 'conversations'), { recursive: true });
    const db = new DatabaseSync(join(root, 'conversations', 'cp.db'));
    db.exec('CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,status INTEGER,metadata BLOB,step_payload BLOB);');
    db.prepare('INSERT INTO gen_metadata VALUES (?,?)').run(0, gen);
    const insert = db.prepare('INSERT INTO steps VALUES (?,?,?,?,?)');
    insert.run(0, 14, 3, at(1735689600), null);
    insert.run(1, 15, 3, at(1735689601), null);
    // Compaction: summary in payload field 30.5, usage mirrored in metadata field 9.
    insert.run(2, 23, 3, Buffer.concat([at(1735689700), bytes(9, usage(1401, 5000, 300, 4000, 'req-cp'))]), bytes(30, bytes(5, 'summary')));
    // Non-compaction checkpoint (title summary without field 5): usage still counts, but not as compaction.
    insert.run(3, 23, 3, Buffer.concat([at(1735689800), bytes(9, usage(1401, 100, 20, 0, 'req-title'))]), bytes(30, bytes(4, 'title')));
    db.close();
    const database = readDatabase(root, 'cp');
    assert.deepEqual(database.checkpointSteps, [2, 3]);
    assert.deepEqual(database.checkpoints.map(c => c.stepIndex), [2, 3]);
    assert.deepEqual(database.checkpointRequests.map(c => [c.stepIndex, c.isCompaction, c.modelName, c.inputTokens, c.cacheReadTokens, c.outputTokens, c.requestId]), [
      [2, true, 'Claude Opus 5.5 (Medium)', 5000, 4000, 300, 'req-cp'],
      [3, false, 'Claude Opus 5.5 (Medium)', 100, 0, 20, 'req-title']
    ]);
    const events = requestEvents(database, 'cp');
    assert.equal(events.length, 3);
    const compaction = events.find(e => e.kind === 'compaction');
    assert.equal(compaction.id, 'req-cp');
    assert.equal(compaction.tps, null);
    assert.equal(events.find(e => e.kind === 'checkpoint').role, 'checkpoint');
    // Compaction usage counts toward the summary, but its prefill time must not drag down avg speed.
    const summary = summarizeRequests([
      { id: 'a', timestampMs: 1, model: 'Gemini 4 Neon', inputTokens: 0, cacheReadTokens: 0, outputTokens: 100, effectiveGenMs: 1000, tps: 100, status: 'success' },
      { id: 'b', timestampMs: 2, model: 'Gemini 4 Neon', kind: 'compaction', role: 'compaction', inputTokens: 5000, cacheReadTokens: 0, outputTokens: 100, durationMs: 100000, status: 'success' }
    ], { start: 0, end: 10 });
    assert.equal(summary.requests.length, 2);
    assert.equal(summary.tokens, 5200);
    assert.equal(summary.models[0].requests, 2);
    assert.equal(summary.models[0].avgTps, 100);
    // A compaction rewrites the prompt prefix, so the request after it is not a cache anomaly.
    const cacheA = { id: 'ca', conversationId: 'c', timestampMs: 0, model: 'Gemini 4 Neon', inputTokens: 0, cacheReadTokens: 90000, status: 'success' };
    const compact = { id: 'cc', conversationId: 'c', timestampMs: 1000, model: 'Gemini 4 Neon', kind: 'compaction', role: 'compaction', inputTokens: 5000, cacheReadTokens: 0, status: 'success' };
    const cacheB = { id: 'cb', conversationId: 'c', timestampMs: 2000, model: 'Gemini 4 Neon', inputTokens: 100000, cacheReadTokens: 0, status: 'success' };
    assert.equal(annotateCacheAnomalies([cacheA, cacheB]).has('cb'), true);
    assert.equal(annotateCacheAnomalies([cacheA, compact, cacheB]).has('cb'), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('classifyCheckpoint treats only summary-bearing or superseded CHECKPOINT steps as compactions', () => {
  const varint = value => { const a = []; let n = BigInt(value); do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; a.push(b); } while (n); return Buffer.from(a); };
  const bytes = (n, value) => { const b = Buffer.from(value); return Buffer.concat([varint(n * 8 + 2), varint(b.length), b]); };
  const withSummary = bytes(30, bytes(5, 'summary'));
  const withoutSummary = bytes(30, bytes(4, 'title'));
  assert.equal(classifyCheckpoint(withSummary, { status: 3, hasStatus: true }).isCompaction, true);
  assert.equal(classifyCheckpoint(withoutSummary, { status: 3, hasStatus: true }).isCompaction, false);
  assert.equal(classifyCheckpoint(null, { status: 5, hasStatus: true }).isCompaction, true);
  assert.equal(classifyCheckpoint(null, { status: 3, hasStatus: true }).isCompaction, false);
  assert.equal(classifyCheckpoint(null, { hasPayload: false, hasStatus: true, status: 3 }).isCompaction, true);
});

test('USD->CNY rate: live fetch is cached for a day, bad or failed fetches fall back to 6.7', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fx-'));
  try {
    let calls = 0;
    const live = createPricingStore(dir, { fetcher: async () => { calls++; return { ok: true, text: async () => JSON.stringify({ rates: { CNY: 7.05 } }) }; } });
    assert.deepEqual([(await live.fxRate()).rate, (await live.fxRate()).source], [7.05, 'cache']);
    assert.equal(calls, 1);
    const dir2 = mkdtempSync(join(tmpdir(), 'agy-fx-'));
    try {
      const bad = createPricingStore(dir2, { fetcher: async () => ({ ok: true, text: async () => '{"rates":{"CNY":700}}' }) });
      assert.deepEqual(await bad.fxRate(), { rate: 6.7, at: null, source: 'fallback' });
      const down = createPricingStore(dir2, { fetcher: async () => { throw new Error('offline'); } });
      assert.equal((await down.fxRate()).rate, 6.7);
    } finally { rmSync(dir2, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('per-model caps stay put when the same cycle is refreshed again with no new usage', () => {
  const cycle = Date.UTC(2026, 11, 9, 0, 0);
  const intervals = [{ startMs: cycle, endMs: cycle + 600_000, dFrac: 0.01, safetyCost: 0 }];
  const reqs = [{ billedAt: cycle + 60_000, cost: 1.2, label: 'Gemini 4 Carbon' }];
  const prior = { 'Gemini 4 Carbon': { estimateUsd: 200, weight: 6 } };
  const first = calibrateModelCaps(intervals, reqs, prior, cycle);
  const capOf = res => res.list.find(m => m.model === 'Gemini 4 Carbon').estimateUsd;
  assert.ok(capOf(first) < 200 && capOf(first) > 120, `folded once: ${capOf(first)}`);
  let state = JSON.parse(JSON.stringify(first.state));
  for (let i = 0; i < 4; i++) {
    // Reset times jitter by a few seconds between refreshes.
    const again = calibrateModelCaps(intervals, reqs, state, cycle + (i % 2 ? 2_000 : -2_000));
    assert.equal(capOf(again), capOf(first));
    state = JSON.parse(JSON.stringify(again.state));
  }
  const nextCycle = cycle + 5 * 3600_000;
  const moved = calibrateModelCaps([{ ...intervals[0], startMs: nextCycle, endMs: nextCycle + 600_000 }], [{ ...reqs[0], billedAt: nextCycle + 60_000 }], state, nextCycle);
  assert.ok(capOf(moved) < capOf(first), 'a new cycle folds its evidence into the previous result');
});

test('safety log calls are paired across scans, keep their own second and are not counted again after a rename', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-safety-scan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let log = join(dir, 'cli.log');
  const at = new Date(2026, 11, 6, 12, 0, 2).getTime();
  writeFileSync(log, 'I1206 12:00:02.000000 101 llm_monitor.go:758] LLM Monitor severe_internal_risks_agy: Trajectory formatted, length: 350000\n');
  const scanner = createSafetyLogScanner(join(dir, 'state'), { discover: () => [log] });
  assert.deepEqual(scanner.eventsSince(at - 3600_000, at + 3600_000, { force: true }), []);
  appendFileSync(log, 'I1206 12:00:02.100000 101 llm_monitor.go:861] LLM Monitor severe_internal_risks_agy: Calling LLM (model: gemini-4-hydrogen-sonar)\n');
  const events = scanner.eventsSince(at - 3600_000, at + 3600_000, { force: true });
  assert.equal(events.length, 1);
  assert.ok(Math.abs(events[0].costUsd - 0.15) < 0.01, `the split pair is still a heavy call, got ${events[0].costUsd}`);
  assert.equal(events[0].tsMs, at, 'a 12:00:02 call is not moved to 12:00:30');
  const renamed = join(dir, 'cli-20261206.log');
  renameSync(log, renamed);
  log = renamed;
  assert.equal(scanner.eventsSince(at - 3600_000, at + 3600_000, { force: true }).reduce((sum, ev) => sum + ev.costUsd, 0), events[0].costUsd);
});

test('a forked conversation finds its first own step even when that first record is long', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-first-step-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const logs = join(dir, 'brain', 'conv-fork', '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  const first = JSON.stringify({ step_index: 22, type: 'USER_INPUT', content: 'x'.repeat(200_000) });
  writeFileSync(join(logs, 'transcript.jsonl'), `${first}\n${JSON.stringify({ step_index: 23 })}\n`);
  assert.equal(readFirstTranscriptStepIndex(dir, 'conv-fork'), 22);
});

test('Orchestrator execution steps are priced and pooled as Hydrogen, planner steps as Carbon', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-orch-pool-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rates = createPricingStore(dir).get().rates;
  const at = new Date(2026, 11, 6, 12, 0, 0).getTime();
  const step = role => ({ model: 'Orchestrator (Carbon)', role, inputTokens: 1e6, outputTokens: 0, timestampMs: at });
  assert.equal(estimateCost(step('execution'), rates), estimateCost({ model: 'Gemini 4 Hydrogen (High)', inputTokens: 1e6, outputTokens: 0, timestampMs: at }, rates));
  assert.equal(requestQuotaPoolKey('Orchestrator (Carbon)', false, true, 'execution'), 'gemini');
  assert.equal(requestQuotaPoolKey('Orchestrator (Carbon)', false, true, 'planner'), 'carbon');
  assert.equal(requestQuotaPoolKey('Orchestrator (Claude Opus 5.5)', false, true, 'execution'), 'gemini');
});

test('safety checks made while another account was signed in do not count toward this account', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-safety-accounts-'));
  try {
    const rates = createPricingStore(dir).get().rates;
    const t0 = new Date(2026, 11, 6, 12, 0, 0).getTime();
    const estimateWith = (name, safetyEvents) => {
      const tracker = createQuotaTracker(join(dir, name));
      tracker.recordAccount('a@example.com', t0 - 3 * 3600_000, { knownAccountCount: 2 });
      tracker.recordAccount('b@example.com', t0 - 1800_000, { knownAccountCount: 2 });
      const reqs = [1, 2, 3].map(i => ({ id: `b${i}`, model: 'Gemini 4 Hydrogen (High)', timestampMs: t0 - 1500_000 + i * 60_000, durationMs: 500, inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }));
      const groups = [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.97, resetTimeMs: t0 + 4 * 3600_000 }] }];
      return tracker.observe(groups, reqs, rates, t0, 'b@example.com', { knownAccountCount: 2, safetyEvents }).estimates[0].estimateUsd;
    };
    const base = estimateWith('none', []);
    // Both checks fall inside this 5-hour cycle; only the second one happened under account B.
    assert.equal(estimateWith('other', [{ tsMs: t0 - 2700_000, costUsd: 0.15 }]), base);
    assert.ok(estimateWith('own', [{ tsMs: t0 - 600_000, costUsd: 0.15 }]) > base);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('expanded pricing catalog, dedicated Carbon/3P pool isolation, lease refund healing, active lease spike trimming, unpriced guard, safety attribution, and per-model caps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-quota-v2-'));
  try {
    const rates = createPricingStore(dir).get().rates;
    const decTs = new Date(2026, 11, 6, 12, 0, 0).getTime();
    // Expanded catalog covers GPT-6, o3, Claude Fable/4.x, Gemini Helix, Flash Low tiers, and worker aliases
    assert.ok(Math.abs(estimateCost({ model: 'GPT-6 Astra', inputTokens: 1e6, outputTokens: 1e6, timestampMs: decTs }, rates) - 60) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'o3', inputTokens: 1e6, outputTokens: 1e6, timestampMs: decTs }, rates) - 10) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'Claude Fable 5.2 (High)', inputTokens: 1e6, outputTokens: 1e6, timestampMs: decTs }, rates) - 48) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'Opus 5.5', inputTokens: 1e6, outputTokens: 1e6, timestampMs: decTs }, rates) - 24) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'Gemini 4 Helix (High)', inputTokens: 1e6, outputTokens: 1e6, timestampMs: decTs }, rates) - 2.8) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'Gemini 3.8 Flash (Low)', inputTokens: 1e6, outputTokens: 1e6, timestampMs: decTs }, rates) - 2.8) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'Gemini 3.8 Flash (High)', inputTokens: 1e6, outputTokens: 1e6, timestampMs: decTs }, rates) - 4.5) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'gemini-flash-worker-agy', inputTokens: 1e6, outputTokens: 1e6, timestampMs: decTs }, rates) - 9) < 1e-9);

    // 1) Lease refund healing: post-gap dip 0.80 -> 0.74 ($1 + 5% lease) followed by refund + spend to 0.755 ($4.50 total) heals to $100
    const refundTracker = createQuotaTracker(join(dir, 'refund'));
    const wkReset = decTs + 5 * 86400_000;
    refundTracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.80, resetTimeMs: wkReset }] }],
      [], rates, decTs, 'u@example.com'
    );
    const req1 = [{ id: 'r1', model: 'Gemini 4 Carbon (High)', timestampMs: decTs + 10_000, durationMs: 500, inputTokens: 250_000, cacheReadTokens: 0, outputTokens: 0 }]; // $1.00
    refundTracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.74, resetTimeMs: wkReset }] }],
      req1, rates, decTs + 60_000, 'u@example.com'
    );
    const reqsAfterRefund = [
      ...req1,
      ...[1, 2, 3, 4].map(i => ({ id: `r1-${i}`, model: 'Gemini 4 Carbon (High)', timestampMs: decTs + (60 + i * 20) * 1000, durationMs: 500, inputTokens: 218_750, cacheReadTokens: 0, outputTokens: 0 })) // +$3.50 => $4.50 total
    ];
    const healed = refundTracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.755, resetTimeMs: wkReset }] }],
      reqsAfterRefund, rates, decTs + 300_000, 'u@example.com'
    ).estimates[0];
    assert.ok(Math.abs(healed.estimateUsd - 100) < 0.5, `Expected ~$100 after lease refund healing, got ${healed.estimateUsd}`);
    assert.equal(healed.observedRequests, 5);

    // 2) Active unrefunded lease spike trimming + per-model caps (Carbon ~$1000 vs Hydrogen ~$2000) + safety log attribution (Gemini only)
    const logFile = join(dir, 'cli-20261206.log');
    writeFileSync(logFile, [
      'I1206 12:02:10.000000 101 llm_monitor.go:758] LLM Monitor severe_internal_risks_agy: Trajectory formatted, length: 350000',
      'I1206 12:02:10.100000 101 llm_monitor.go:861] LLM Monitor severe_internal_risks_agy: Calling LLM (model: gemini-4-hydrogen-sonar)'
    ].join('\n') + '\n');
    const scanner = createSafetyLogScanner(join(dir, 'safety'), { discover: () => [logFile] });
    const safetyEvents = scanner.eventsSince(decTs - 3600_000, decTs + 3600_000, { force: true });
    assert.equal(safetyEvents.length, 1);
    assert.ok(Math.abs(safetyEvents[0].costUsd - 0.15) < 0.01, `350k chars (~100k tok @ $1.5/M) => ~$0.15, got ${safetyEvents[0].costUsd}`);

    const spikeTracker = createQuotaTracker(join(dir, 'spike'));
    const spikeReqs = [];
    let f = 1.0;
    let cur = decTs;
    // 5 pure Carbon steps: $1.00 each (250k input @ $4/M), 0.1% drop each => Carbon cap = $1000
    for (let i = 1; i <= 5; i++) {
      cur += 120_000;
      f = Number((f - 0.001).toFixed(6));
      spikeReqs.push({ id: `c${i}`, model: 'Gemini 4 Carbon (High)', timestampMs: cur - 5000, durationMs: 500, inputTokens: 250_000, cacheReadTokens: 0, outputTokens: 0 });
      spikeTracker.observe([{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: f, resetTimeMs: wkReset }] }], spikeReqs, rates, cur, 'u@example.com');
    }
    // 2 pure Hydrogen steps: $2.00 each (~1.333M input @ $1.5/M), 0.1% drop each => Hydrogen cap = $2000
    for (let i = 1; i <= 2; i++) {
      cur += 120_000;
      f = Number((f - 0.001).toFixed(6));
      spikeReqs.push({ id: `h${i}`, model: 'Gemini 4 Hydrogen (High)', timestampMs: cur - 5000, durationMs: 500, inputTokens: 1_333_333, cacheReadTokens: 0, outputTokens: 0 });
      spikeTracker.observe([{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: f, resetTimeMs: wkReset }] }], spikeReqs, rates, cur, 'u@example.com');
    }
    // Sudden active lease spike: $0.50 Carbon spend (expected ~0.04%), but Google locks +0.60% lease (total 0.64% jump!)
    cur += 120_000;
    f = Number((f - 0.0064).toFixed(6));
    spikeReqs.push({ id: 'lease-step', model: 'Gemini 4 Carbon (High)', timestampMs: cur - 5000, durationMs: 500, inputTokens: 125_000, cacheReadTokens: 0, outputTokens: 0 });
    const withLease = spikeTracker.observe(
      [
        { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: f, resetTimeMs: wkReset }] },
        { displayName: 'Claude and GPT models', buckets: [{ bucketId: 'claude-weekly', window: 'weekly', remainingFraction: 0.98, resetTimeMs: wkReset }] }
      ],
      [
        ...spikeReqs,
        { id: '3p-1', model: 'Opus 5.5', timestampMs: cur - 8000, durationMs: 500, inputTokens: 250_000, cacheReadTokens: 0, outputTokens: 0 },
        { id: '3p-2', model: 'Claude Fable 5.2', timestampMs: cur - 6000, durationMs: 500, inputTokens: 125_000, cacheReadTokens: 0, outputTokens: 0 },
        { id: '3p-3', model: 'o3', timestampMs: cur - 4000, durationMs: 500, inputTokens: 500_000, cacheReadTokens: 0, outputTokens: 0 }
      ],
      rates,
      cur,
      'u@example.com',
      { safetyEvents: [{ tsMs: decTs + 90_000, costUsd: 0.15 }] }
    ).estimates;

    const gemEst = withLease[0], claudeEst = withLease[1];
    assert.ok(gemEst.reservedFraction >= 0.005, `Expected ~0.6% active lease trimmed, got ${gemEst.reservedFraction}`);
    assert.ok(gemEst.estimateUsd > 1150 && gemEst.estimateUsd < 1400, `Expected lease-trimmed ~$1270 cap (not ~$705 crushed by lease), got ${gemEst.estimateUsd}`);
    assert.ok(Math.abs(gemEst.safetyCostUsd - 0.15) < 1e-6, 'Gemini pool receives safety log credit');
    assert.equal(claudeEst.safetyCostUsd, 0, 'Claude/GPT pool never receives Gemini safety log credit');
    assert.ok(Math.abs(claudeEst.estimateUsd - 150) < 1e-6, `Expected independent Claude/GPT cap ($3 / 2% = $150), got ${claudeEst.estimateUsd}`);
    const carbonCap = gemEst.modelCaps.find(m => m.model === 'Carbon')?.estimateUsd;
    const hydroCap = gemEst.modelCaps.find(m => m.model === 'Hydrogen')?.estimateUsd;
    assert.ok(carbonCap > 950 && carbonCap < 1100, `Expected Carbon per-model cap ~$1000, got ${carbonCap}`);
    assert.ok(hydroCap > 1900 && hydroCap < 2100, `Expected Hydrogen per-model cap ~$2000, got ${hydroCap}`);

    // 3) Unpriced future model in a segment quarantines that segment instead of dragging down pool estimateUsd
    const unpricedTracker = createQuotaTracker(join(dir, 'unpriced'));
    const uReqs1 = [
      { id: 'u-unpriced', model: 'Gemini 99 Future', timestampMs: decTs + 5000, durationMs: 500, inputTokens: 2_000_000, cacheReadTokens: 0, outputTokens: 0 },
      { id: 'u-c1', model: 'Gemini 4 Carbon', timestampMs: decTs + 8000, durationMs: 500, inputTokens: 100_000, cacheReadTokens: 0, outputTokens: 0 }
    ];
    // Segment 1 dropped 5% mostly from unpriced Gemini 99 Future -> must NOT report $0.40 / 0.05 = $8!
    const seg1 = unpricedTracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.95, resetTimeMs: wkReset }] }],
      uReqs1, rates, decTs + 20_000, 'u@example.com'
    ).estimates[0];
    assert.equal(seg1.estimateUsd, null);
    assert.equal(seg1.unpricedRequests, 1);
    // Subsequent priced-only segment ($4 across 1% => $400) calibrates cleanly!
    const uReqs2 = [
      ...uReqs1,
      ...[1, 2, 3].map(i => ({ id: `u-ok-${i}`, model: 'Gemini 4 Carbon', timestampMs: decTs + (30 + i * 5) * 1000, durationMs: 500, inputTokens: i === 3 ? 500_000 : 250_000, cacheReadTokens: 0, outputTokens: 0 }))
    ];
    const seg2 = unpricedTracker.observe(
      [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.94, resetTimeMs: wkReset }] }],
      uReqs2, rates, decTs + 60_000, 'u@example.com'
    ).estimates[0];
    assert.ok(Math.abs(seg2.estimateUsd - 400) < 1e-6, `Expected clean $400 after unpriced segment quarantined, got ${seg2.estimateUsd}`);

    // 4) Official Nano Banana 3 pricing (token-based + 8K/4K resolution & imageOutputTokens)
    const priceStore = createPricingStore(join(dir, 'nb3-price'));
    const nbRates = priceStore.get().rates;
    assert.ok(Math.abs(estimateCost({ model: 'gemini-nano-banana-3', inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000 }, nbRates) - 9.15) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'nano-banana-3', resolution: '8K' }, nbRates) - 0.3402) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'Gemini Nano Banana 3', imageResolution: '4K', imageCount: 2 }, nbRates) - 0.226) < 1e-9);
    assert.ok(Math.abs(estimateCost({ model: 'nano-banana-3', imageOutputTokens: 11_340 }, nbRates) - 0.3402) < 1e-9);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
