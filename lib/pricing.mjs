import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProxyFetcher } from './proxy.mjs';
const SOURCE = 'https://aistudio.google.com/docs/pricing';
const verifiedAt = '2026-11-19';
// Official Standard API prices, USD per million tokens. Output includes thinking.
const baseline = [
  { model: 'gemini-4-carbon', input: 2, cache: 0.1, output: 10, until: '2026-12-01', next: { input: 4, cache: 0.2, output: 20 } },
  { model: 'gemini-4-argon', input: 2, cache: 0.1, output: 10, until: '2026-12-01', next: { input: 4, cache: 0.2, output: 20 } },
  { model: 'gemini-4-neon', input: 3, cache: 0.15, output: 15 },
  { model: 'gemini-4-hydrogen', input: 1.5, cache: 0.075, output: 7.5 },
  { model: 'gemini-4-helix', input: 0.3, cache: 0.015, output: 2.5 },
  { model: 'gemini-3.8-flash-low', input: 0.3, cache: 0.03, output: 2.5 },
  { model: 'gemini-3.8-flash', input: 0.75, cache: 0.075, output: 3.75, until: '2027-01-01', next: { input: 1.5, cache: 0.15, output: 7.5 } },
  { model: 'gemini-3.7-flash-low', input: 0.3, cache: 0.03, output: 2.5 },
  { model: 'gemini-3.7-flash', input: 0.75, cache: 0.075, output: 3.75, until: '2027-01-01', next: { input: 1.5, cache: 0.15, output: 7.5 } },
  { model: 'gemini-3.6-flash-low', input: 0.3, cache: 0.03, output: 2.5 },
  { model: 'gemini-3.6-flash', input: 0.75, cache: 0.075, output: 3.75, until: '2027-01-01', next: { input: 1.5, cache: 0.15, output: 7.5 } },
  { model: 'gemini-3.5-flash-extra-low', input: 0.3, cache: 0.03, output: 2.5 },
  { model: 'gemini-3.5-flash-lite', input: 0.3, cache: 0.03, output: 2.5 },
  { model: 'gemini-3.5-flash', input: 1.5, cache: 0.15, output: 9 },
  { model: 'gemini-3.1-pro', input: 2, cache: 0.2, output: 12 },
  { model: 'gemini-3.1-flash-lite', input: 0.25, cache: 0.025, output: 1.5 },
  { model: 'gemini-nano-banana-3', input: 1.5, cache: 0.15, output: 7.5, imageOutput: 30, imageResolutions: { '1k': 0.0336, '2k': 0.0504, '4k': 0.113, '8k': 0.3402 } },
  { model: 'gemini-nano-banana-2.1', input: 1.5, cache: 0.15, output: 7.5, imageOutput: 30, imageResolutions: { '1k': 0.0336, '2k': 0.0504, '4k': 0.113 } },
  { model: 'gemini-3.1-flash-lite-image', input: 0.25, cache: 0.025, output: 1.5, imageOutput: 30, imageResolutions: { '1k': 0.0336 } },
  { model: 'gemini-3.1-flash-image', input: 0.5, cache: 0.05, output: 3, imageOutput: 60, imageResolutions: { '0.5k': 0.045, '1k': 0.067, '2k': 0.101, '4k': 0.151 } },
  { model: 'gemini-for-google-3.1-flash', input: 0.5, cache: 0.05, output: 3 },
  { model: 'gemini-3-flash', input: 0.5, cache: 0.05, output: 3 },
  { model: 'gemini-3-pro-image', input: 2, cache: 0.2, output: 12, imageOutput: 120, imageResolutions: { '1k': 0.134, '2k': 0.134, '4k': 0.24 } },
  { model: 'gemini-2.5-flash-image', input: 0.3, cache: 0.03, output: 2.5, imageOutput: 30, imageResolutions: { '1k': 0.039 } },
  { model: 'gemini-2.5-pro', input: 1.25, cache: 0.125, output: 10 },
  { model: 'gemini-2.5-flash-lite', input: 0.1, cache: 0.01, output: 0.4 },
  { model: 'gemini-2.5-flash', input: 0.3, cache: 0.03, output: 2.5 }
].map(r=>({...r,source:SOURCE,verifiedAt}));
const PARTNER_SOURCE='https://cloud.google.com/model-garden/partner-models/pricing';
const partnerBaseline=[
  { model: 'claude-fable-5-2', input: 8, output: 40, cache: 0.2 },
  { model: 'claude-fable-5-1', input: 10, output: 50, cache: 0.25 },
  { model: 'claude-fable-5', input: 10, output: 50, cache: 1 },
  { model: 'claude-opus-5-5', input: 4, output: 20, cache: 0.2, cacheWrite: 5, cacheWriteTtl: '5m' },
  { model: 'claude-opus-5', input: 5, output: 25, cache: 0.5, cacheWrite: 6.25, cacheWriteTtl: '5m' },
  { model: 'claude-opus-4-8', input: 5, output: 25, cache: 0.5 },
  { model: 'claude-opus-4-7', input: 5, output: 25, cache: 0.5 },
  { model: 'claude-opus-4-6', input: 5, output: 25, cache: 0.5 },
  { model: 'claude-opus-4-5', input: 5, output: 25, cache: 0.5 },
  { model: 'claude-sonnet-5-5', input: 2, output: 10, cache: 0.1, cacheWrite: 2.5, cacheWriteTtl: '5m' },
  { model: 'claude-sonnet-5', input: 2, output: 10, cache: 0.2, cacheWrite: 2.5, cacheWriteTtl: '5m' },
  { model: 'claude-sonnet-4-6', input: 3, output: 15, cache: 0.3 },
  { model: 'claude-sonnet-4-5', input: 3, output: 15, cache: 0.3 },
  { model: 'claude-haiku-5-5', input: 0.1, output: 0.5, cache: 0.01 },
  { model: 'claude-haiku-4-5', input: 1, output: 5, cache: 0.1 },
  { model: 'gpt-6-astra', input: 10, output: 50, cache: 1 },
  { model: 'gpt-6.1-sol', input: 2, output: 10, cache: 0.1 },
  { model: 'gpt-6.1-terra', input: 1, output: 5, cache: 0.05 },
  { model: 'gpt-6-sol', input: 2, output: 10, cache: 0.2 },
  { model: 'gpt-6-luna', input: 0.1, output: 0.5, cache: 0.01 },
  { model: 'gpt-5.6-terra', input: 2, output: 12, cache: 0.2 },
  { model: 'gpt-5.6-luna', input: 0.2, output: 1.2, cache: 0.02 },
  { model: 'gpt-5.6', input: 4, output: 20, cache: 0.4 },
  { model: 'gpt-5.5', input: 5, output: 30, cache: 0.5 },
  { model: 'gpt-5.4-mini', input: 0.75, output: 4.5, cache: 0.075 },
  { model: 'gpt-5.4-nano', input: 0.2, output: 1.25, cache: 0.02 },
  { model: 'gpt-5.4', input: 2.5, output: 15, cache: 0.25 },
  { model: 'gpt-5.3-codex', input: 1.75, output: 14, cache: 0.175 },
  { model: 'gpt-5.2', input: 1.75, output: 14, cache: 0.175 },
  { model: 'gpt-5.1', input: 1.25, output: 10, cache: 0.125 },
  { model: 'gpt-5-mini', input: 0.25, output: 2, cache: 0.025 },
  { model: 'gpt-5-nano', input: 0.05, output: 0.4, cache: 0.005 },
  { model: 'gpt-5', input: 1.25, output: 10, cache: 0.125 },
  { model: 'gpt-4.1-mini', input: 0.4, output: 1.6, cache: 0.1 },
  { model: 'gpt-4.1', input: 2, output: 8, cache: 0.5 },
  { model: 'gpt-4o-mini', input: 0.15, output: 0.6, cache: 0.075 },
  { model: 'gpt-4o', input: 2.5, output: 10, cache: 1.25 },
  { model: 'o4-mini', input: 1.1, output: 4.4, cache: 0.275 },
  { model: 'o3-mini', input: 1.1, output: 4.4, cache: 0.55 },
  { model: 'o3', input: 2, output: 8, cache: 0.5 },
  { model: 'gpt-oss-120b', input: 0.8, output: 2.4, cache: 0.1 }
].map(r=>({...r,source:PARTNER_SOURCE,verifiedAt}));
export function modelKey(label) { return String(label||'').toLowerCase().replace(/\([^)]*\)/g,'').trim().replace(/\s+/g,'-').replace(/(claude-(?:opus|sonnet|haiku|fable)-\d+)\.(\d+)/,'$1-$2'); }
export function pricingKey(request) {
  const raw = String(request?.model || '').trim();
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*3(?:\b|[-_])/i.test(raw)) return 'gemini-nano-banana-3';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2[.-]1(?:\b|[-_])/i.test(raw)) return 'gemini-nano-banana-2.1';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2[\s-]*lite(?:\b|[-_])/i.test(raw)) return 'gemini-3.1-flash-lite-image';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2(?:\b|[-_])/i.test(raw)) return 'gemini-3.1-flash-image';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*pro(?:\b|[-_])/i.test(raw)) return 'gemini-3-pro-image';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana(?:\b|[-_])/i.test(raw)) return 'gemini-2.5-flash-image';
  if (/^gemini-flash-worker-agy$/i.test(raw)) return 'gemini-4-hydrogen';
  if (/^gemini-(?:4-)?neon-worker-agy$/i.test(raw)) return 'gemini-4-neon';
  if (/^gemini-pro-(?:default|agent|b)$/i.test(raw)) return 'gemini-3.1-pro';
  if (/^gemini-3-flash-(?:[abd]|agent)$/i.test(raw)) return 'gemini-3.5-flash';
  if (/^gemini-3-flash-c$/i.test(raw)) return 'gemini-3-flash';
  if (/^gemini-3\.8-flash-n$/i.test(raw)) return 'gemini-3.8-flash';
  if (/^gemini-3\.7-flash-safety-le$/i.test(raw)) return 'gemini-3.7-flash';
  if (/orchestrator/i.test(raw)) {
    if (request?.role === 'execution' && /^orchestrator\b/i.test(raw)) return 'gemini-4-hydrogen';
    const claude = raw.match(/(?:claude[\s-]*)?(opus|sonnet|haiku|fable)[\s-]*(\d+)(?:[.-](\d+))?/i);
    if (claude) return `claude-${claude[1].toLowerCase()}-${claude[2]}${claude[3] ? `-${claude[3]}` : ''}`;
    const gFlash = raw.match(/gemini[\s-]*(\d+(?:\.\d+)?)[\s-]*flash/i);
    if (gFlash) return `gemini-${gFlash[1]}-flash`;
    if (/helix/i.test(raw)) return 'gemini-4-helix';
    if (/hydrogen/i.test(raw)) return 'gemini-4-hydrogen';
    if (/neon/i.test(raw)) return 'gemini-4-neon';
    if (/argon/i.test(raw)) return 'gemini-4-argon';
    if (/carbon/i.test(raw)) return 'gemini-4-carbon';
    if (request?.role === 'execution') return 'gemini-4-hydrogen';
    return 'gemini-4-carbon';
  }
  const flashLow = raw.match(/^gemini[\s-]*(3\.[678])[\s-]*flash[\s-]*(?:\(\s*low\s*\)|-low)$/i);
  if (flashLow) return `gemini-${flashLow[1]}-flash-low`;
  if (/^gemini[\s-]*3\.5[\s-]*flash[\s-]*(?:\(\s*extra[\s-]*low\s*\)|-extra-low)$/i.test(raw)) return 'gemini-3.5-flash-extra-low';
  const bareClaude = raw.match(/^(opus|sonnet|haiku|fable)[\s-]+(\d+)(?:[.-](\d+))?(?:\b|\s|\()/i);
  if (bareClaude) return `claude-${bareClaude[1].toLowerCase()}-${bareClaude[2]}${bareClaude[3] ? `-${bareClaude[3]}` : ''}`;
  const codename = raw.match(/^gemini-(hydrogen|neon|helix)(?=-|$)/i);
  if (codename) return `gemini-4-${codename[1].toLowerCase()}`;
  return modelKey(raw);
}
function normalizeImageResolution(value, modelRaw = '') {
  const probe = String(value || '').trim().toLowerCase() || (String(modelRaw || '').match(/(?:^|[-_\s(])(8k|4k|2k|1k|0\.5k|8192|4096|2048|1024|512)(?:px)?(?=$|[-_\s)])/i)?.[1]?.toLowerCase() || '');
  if (!probe) return '';
  if (probe === '8k' || probe.startsWith('8192')) return '8k';
  if (probe === '4k' || probe.startsWith('4096')) return '4k';
  if (probe === '2k' || probe.startsWith('2048')) return '2k';
  if (probe === '1k' || probe.startsWith('1024')) return '1k';
  if (probe === '0.5k' || probe.startsWith('512')) return '0.5k';
  return '';
}
export function estimateCost(request, rates) {
  if (!request || !Array.isArray(rates) || !rates.length) return null;
  const key = pricingKey(request);
  if (!key) return null;
  let rate = rates.find(r => r && key === r.model);
  if (!rate) {
    let bestLen = -1;
    for (const r of rates) {
      if (r && typeof r.model === 'string' && key.startsWith(r.model + '-') && r.model.length > bestLen) {
        rate = r;
        bestLen = r.model.length;
      }
    }
  }
  if (!rate) return null;
  const date = Number.isFinite(request.timestampMs) ? new Date(request.timestampMs).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  const active = rate.until && date >= rate.until ? rate.next : rate;
  if (!active || ![active.input, active.output, active.cache].every(Number.isFinite)) return null;
  const inputTokens = Number(request.inputTokens) || 0;
  const cacheReadTokens = Number(request.cacheReadTokens) || 0;
  const outputTokens = Number(request.outputTokens) || 0;
  const imageOutputTokens = Number(request.imageOutputTokens) || 0;
  let imageCost = 0;
  if (imageOutputTokens > 0 && Number.isFinite(active.imageOutput)) {
    imageCost = (imageOutputTokens * active.imageOutput) / 1e6;
  } else if (active.imageResolutions && typeof active.imageResolutions === 'object') {
    const resKey = normalizeImageResolution(request.imageResolution ?? request.resolution ?? request.imageSize, request.model);
    const perImage = resKey ? active.imageResolutions[resKey] : undefined;
    const explicitCount = Number(request.imageCount);
    if (Number.isFinite(perImage) && (resKey || explicitCount > 0)) {
      imageCost = perImage * (Number.isFinite(explicitCount) && explicitCount > 0 ? explicitCount : 1);
    }
  }
  if (inputTokens + cacheReadTokens + outputTokens <= 0 && imageCost <= 0) return 0;
  const cost = (inputTokens * active.input + cacheReadTokens * active.cache + outputTokens * active.output) / 1e6 + imageCost;
  return Number.isFinite(cost) ? cost : null;
}
export function parseOfficialPricing(markdown, date=new Date().toISOString().slice(0,10)) {
  const rates=[];
  for (const section of markdown.split(/^## /m).slice(1)) {
    const id=section.match(/id="(gemini-[^"]+)"/i)?.[1];
    if (!id || /image|live|tts|embedding|robotics/.test(id)) continue;
    const standard=section.split(/tab title="Standard"/)[1]?.split(/\{% \/tab %\}/)[0];
    if (!standard) continue;
    const price=label=>{const chunk=standard.split(new RegExp(`\\* ${label}[^\\n]*\\n`,'i'))[1]?.split(/\n\s*---/)[0]?.replace(/[^\n]*\(storage price\)[^\n]*/gi,'');return chunk?.match(/\$([\d.]+)/g)?.map(s=>Number(s.slice(1)))||[];};
    const input=price('Input price'), output=price('Output price'), cache=price('Context caching price');
    if (!input.length||!output.length||!cache.length) continue;
    const r={model:id,input:input[0],output:output[0],cache:cache[0],source:SOURCE,verifiedAt:date};
    const future=standard.match(/starting ([A-Z][a-z]+ \d{1,2}, \d{4})/i);
    if(future&&input[1]!=null&&output[1]!=null&&cache[1]!=null){
      r.until=new Date(future[1]+' 00:00:00 UTC').toISOString().slice(0,10);
      r.next={input:input[1],output:output[1],cache:cache[1]};
    }
    // Multi-modality prices need a richer usage breakdown. Leave them unpriced.
    if(!r.until&&[input,output,cache].some(values=>values.length>1))continue;
    rates.push(r);
  }
  return rates;
}
export function parsePartnerPricing(html, date=new Date().toISOString().slice(0,10)) {
  if (typeof html !== 'string' || !html) return [];
  const matches=[];
  const re=/>\s*(?:Claude\s+)?(Opus|Sonnet|Haiku|Fable)\s+(\d+(?:\.\d+)?)(?:\s*\([^<]*\))?\s*</gi;
  let m;
  while((m=re.exec(html))!==null){
    matches.push({family:m[1].toLowerCase(),version:m[2].replace(/\./g,'-'),index:m.index});
  }
  const seen=new Set(),rates=[];
  for(let i=0;i<matches.length;i++){
    const cur=matches[i],id=`claude-${cur.family}-${cur.version}`;
    if(seen.has(id))continue;
    const end=Math.min(i+1<matches.length?matches[i+1].index:html.length,cur.index+6500);
    const text=html.slice(cur.index,end).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
    const inM=text.match(/(?<!Batch\s)\bInput\s*\$([\d.]+)/i);
    const outM=text.match(/(?<!Batch\s)\bOutput\s*\$([\d.]+)/i);
    const cacheM=text.match(/(?<!Batch\s)\bCache\s+(?:Hit|Read)\s*\$([\d.]+)/i);
    const cwM=text.match(/(?<!Batch\s)\b5m\s+Cache\s+Write\s*\$([\d.]+)/i);
    const input=Number(inM?.[1]),output=Number(outM?.[1]),cache=Number(cacheM?.[1]),cacheWrite=Number(cwM?.[1]);
    if([input,output,cache].every(Number.isFinite)){
      seen.add(id);
      rates.push({model:id,input,output,cache,...(Number.isFinite(cacheWrite)?{cacheWrite,cacheWriteTtl:'5m'}:{}),source:PARTNER_SOURCE,verifiedAt:date});
    }
  }
  return rates;
}
const PRICE_FIELDS=['input','output','cache','cacheWrite'];
const priceOf=rate=>Object.fromEntries(PRICE_FIELDS.filter(key=>rate[key]!=null).map(key=>[key,rate[key]]));
// The live page lists only today's price; keep a dated change we already know, so older requests keep their old price.
export function withKnownPriceChange(live,known=baseline,today=new Date().toISOString().slice(0,10)){
  const builtIn=known.find(rate=>rate.model===live.model);
  if(live.until||!builtIn?.until)return live;
  return today>=builtIn.until
    ?{...live,...priceOf(builtIn),until:builtIn.until,next:priceOf(live)}
    :{...live,until:builtIn.until,next:builtIn.next};
}
export function createPricingStore(directory, { fetcher = createProxyFetcher({ dataDir: directory }) } = {}) {
  const path=join(directory,'pricing.json');
  const defaults=[...baseline,...partnerBaseline];
  const get=()=>{try{const data=JSON.parse(readFileSync(path,'utf8'));if(Array.isArray(data.rates))return {...data,rates:[...data.rates,...defaults.filter(r=>!data.rates.some(p=>p.model===r.model))]};}catch{}return{rates:defaults,checkedAt:verifiedAt,source:SOURCE,status:'snapshot'};};
  const fxPath=join(directory,'fx-rate.json'),validRate=r=>Number.isFinite(r)&&r>=3&&r<=15;
  // shortcut: one free public source plus a fixed fallback; add a second source if it proves flaky.
  async function fxRate(){
    try{const c=JSON.parse(readFileSync(fxPath,'utf8'));if(validRate(c.rate)&&Date.now()-c.at<864e5)return {rate:c.rate,at:c.at,source:'cache'};}catch{}
    try{
      const res=await fetcher('https://open.er-api.com/v6/latest/USD',{signal:AbortSignal.timeout(8000),timeoutMs:8000});
      const rate=res.ok?Number(JSON.parse(await res.text())?.rates?.CNY):NaN;
      if(validRate(rate)){const at=Date.now();mkdirSync(directory,{recursive:true});writeFileSync(fxPath,JSON.stringify({rate,at}));return {rate,at,source:'live'};}
    }catch{}
    return {rate:6.7,at:null,source:'fallback'};
  }
  return {get,fxRate,async refresh(){
    const [mainRes,partnerRes]=await Promise.allSettled([
      fetcher(SOURCE,{headers:{Accept:'text/markdown'},signal:AbortSignal.timeout(15000),timeoutMs:15000}),
      fetcher(PARTNER_SOURCE,{signal:AbortSignal.timeout(15000),timeoutMs:15000})
    ]);
    if(mainRes.status!=='fulfilled'||!mainRes.value.ok)throw Error(`价格查询失败 (${mainRes.status==='fulfilled'?mainRes.value.status:'network'})`);
    const rates=parseOfficialPricing(await mainRes.value.text()).map(live=>withKnownPriceChange(live,baseline));
    if(!rates.length)throw Error('官方价格页面格式已变化');
    let partnerRates=[];
    try{
      if(partnerRes.status==='fulfilled'&&partnerRes.value.ok){
        partnerRates=parsePartnerPricing(await partnerRes.value.text());
      }
    }catch{}
    const merged=[...rates,...(partnerRates.length?partnerRates:get().rates.filter(r=>r.model.startsWith('claude-')))];
    const data={rates:[...merged,...defaults.filter(r=>!merged.some(p=>p.model===r.model))],checkedAt:new Date().toISOString(),source:SOURCE,status:'live'};
    mkdirSync(directory,{recursive:true});writeFileSync(path,JSON.stringify(data,null,2));return data;
  }};
}
