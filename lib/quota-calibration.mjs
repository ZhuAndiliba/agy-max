const REFUND_HEAL_EPSILON = 0.0004;
const LEASE_MAX_AGE_MS = 60 * 60_000;
const LEASE_MIN_EXCESS_FRAC = 0.0035;
const LEASE_OUTLIER_RATIO = 0.45;
const LEASE_MIN_REF_SEGMENTS = 4;
const LEASE_MIN_REF_WEIGHT_USD = 4.0;
const MODEL_CAP_DOMINANCE = 0.9;
const MODEL_CAP_MIN_COST_USD = 0.15;
const MODEL_CAP_MIN_DELTA = 0.001;
const SAFETY_MAX_USD_PER_FULL_POOL = 2500;

/**
 * Evict prior local checkpoints whose remaining fraction dipped below `curFraction` due to
 * a temporary server quota lease that has since been refunded within the same reset cycle.
 * Preserves `points[0]` whenever it anchors a remote gap or carries 0 local requests.
 */
export function healRefundedCheckpoints(points, curFraction, { hadPriorGap = false, priorReqs = 0 } = {}) {
  if (!Array.isArray(points) || !points.length || !Number.isFinite(curFraction)) return points || [];
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const cp = points[i];
    if (!cp) continue;
    const isProtectedAnchor = (Number(cp.observedRequests) || 0) === 0
      || (i === 0 && (hadPriorGap || priorReqs > 0 || cp.fraction <= 0.95));
    if (!isProtectedAnchor && cp.fraction < curFraction - REFUND_HEAL_EPSILON) {
      continue;
    }
    out.push(cp);
  }
  return out;
}

export function sumSafetyEvents(safetyEvents, afterMs, upToMs) {
  if (!Array.isArray(safetyEvents) || !safetyEvents.length) return 0;
  let sum = 0;
  for (const ev of safetyEvents) {
    if (ev && ev.tsMs > afterMs && ev.tsMs <= upToMs && Number.isFinite(ev.costUsd) && ev.costUsd > 0) {
      sum += ev.costUsd;
    }
  }
  return sum;
}

export function clampSafetyCost(rawSafetyUsd, deltaFrac) {
  if (!(rawSafetyUsd > 0) || !(deltaFrac > 0)) return 0;
  return Math.min(rawSafetyUsd, deltaFrac * SAFETY_MAX_USD_PER_FULL_POOL);
}

function weightedMedianCap(samples) {
  const valid = samples.filter(s => Number.isFinite(s.cap) && s.cap > 0 && Number.isFinite(s.weight) && s.weight > 0);
  if (valid.length < LEASE_MIN_REF_SEGMENTS) return 0;
  const totalWeight = valid.reduce((acc, s) => acc + s.weight, 0);
  if (totalWeight < LEASE_MIN_REF_WEIGHT_USD) return 0;
  valid.sort((a, b) => a.cap - b.cap);
  let acc = 0;
  for (const item of valid) {
    acc += item.weight;
    if (acc >= totalWeight * 0.5) return item.cap;
  }
  return valid[valid.length - 1].cap;
}

/**
 * Trim active (<60m old, non-idle) quota lease spikes whose instantaneous cap (`dCost / dFrac`)
 * falls below 45% of the cycle's cost-weighted median cap with >= 0.35% excess drop.
 */
export function trimActiveLeaseSpikes(segments, { base = null, prefix = null, nowMs = Date.now(), maxIdleGapMs = 20 * 60_000 } = {}) {
  if (!Array.isArray(segments) || !segments.length) return { segments: segments || [], reservedFraction: 0 };
  const refSamples = [];
  if (base && base.delta >= 0.005 && base.cost >= 0.2) {
    refSamples.push({ cap: base.cost / base.delta, weight: base.cost });
  }
  if (prefix && prefix.delta >= 0.002 && prefix.cost >= 0.2) {
    refSamples.push({ cap: prefix.cost / prefix.delta, weight: prefix.cost });
  }
  for (const seg of segments) {
    if (seg.dtMs < maxIdleGapMs && seg.dCost >= 0.05 && seg.dFrac > 0) {
      refSamples.push({ cap: seg.dCost / seg.dFrac, weight: seg.dCost });
    }
  }
  const medianCap = weightedMedianCap(refSamples);
  if (!(medianCap > 0)) return { segments, reservedFraction: 0 };

  let reservedFraction = 0;
  const effectiveNow = Number.isFinite(nowMs) ? nowMs : segments[segments.length - 1].endAtMs;
  const trimmed = segments.map(seg => {
    const ageMs = effectiveNow - seg.endAtMs;
    if (seg.dtMs >= maxIdleGapMs || ageMs < 0 || ageMs > LEASE_MAX_AGE_MS || !(seg.dCost > 0) || !(seg.dFrac > 0)) {
      return seg;
    }
    const segCap = seg.dCost / seg.dFrac;
    const expectedFrac = seg.dCost / medianCap;
    const excessFrac = seg.dFrac - expectedFrac;
    if (segCap < medianCap * LEASE_OUTLIER_RATIO && excessFrac >= LEASE_MIN_EXCESS_FRAC) {
      reservedFraction += excessFrac;
      return { ...seg, dFrac: expectedFrac, rate: medianCap, leaseTrimmedFrac: excessFrac };
    }
    return seg;
  });
  return { segments: trimmed, reservedFraction };
}

/**
 * Calibrate per-model equivalent 100% pool caps from intervals dominated (>=90% spend) by a single model,
 * blended with prior same-plan per-model state so users can compare e.g. Carbon vs Neon/Hydrogen in one pool.
 */
const CYCLE_MATCH_TOLERANCE_MS = 15 * 60_000;

const validModelCap = entry => {
  const cap = Number(entry?.estimateUsd ?? entry?.cap);
  if (!Number.isFinite(cap) || cap < 5 || cap > 50_000) return null;
  return { estimateUsd: cap, weight: Math.min(20, Math.max(0.5, Number(entry?.weight) || 1)) };
};

export function calibrateModelCaps(intervals, matchedReqs, priorModelCaps = null, cycleStartMs = null) {
  const nextState = {};
  const bases = {};
  const cycle = Number.isFinite(cycleStartMs) ? cycleStartMs : null;
  if (priorModelCaps && typeof priorModelCaps === 'object' && !Array.isArray(priorModelCaps)) {
    for (const [model, entry] of Object.entries(priorModelCaps)) {
      const cur = validModelCap(entry);
      if (!model || !cur) continue;
      // Reset times jitter by up to a minute, so a nearby start is still the same cycle.
      const sameCycle = cycle != null && Math.abs(Number(entry.cycleStartMs) - cycle) <= CYCLE_MATCH_TOLERANCE_MS;
      // Every refresh re-reads the whole cycle, so fold it into the cap from before the cycle, never into a result that already holds it.
      bases[model] = sameCycle ? validModelCap(entry.base) : cur;
      nextState[model] = sameCycle ? { ...cur, cycleStartMs: entry.cycleStartMs, base: bases[model] } : cur;
    }
  }
  if (Array.isArray(intervals) && intervals.length && Array.isArray(matchedReqs) && matchedReqs.length) {
    const obsByModel = new Map();
    for (const iv of intervals) {
      if (!iv || !(iv.dFrac >= MODEL_CAP_MIN_DELTA) || !(iv.endMs > iv.startMs)) continue;
      let total = 0;
      const byLabel = new Map();
      for (const req of matchedReqs) {
        if (req.billedAt > iv.startMs && req.billedAt <= iv.endMs && req.cost > 0) {
          total += req.cost;
          byLabel.set(req.label, (byLabel.get(req.label) || 0) + req.cost);
        }
      }
      const effCost = total + (Number(iv.safetyCost) || 0);
      if (total < MODEL_CAP_MIN_COST_USD) continue;
      for (const [label, c] of byLabel.entries()) {
        if (c / total >= MODEL_CAP_DOMINANCE) {
          const prev = obsByModel.get(label) || { cost: 0, delta: 0 };
          prev.cost += effCost;
          prev.delta += iv.dFrac;
          obsByModel.set(label, prev);
          break;
        }
      }
    }
    for (const [label, obs] of obsByModel.entries()) {
      if (obs.delta < MODEL_CAP_MIN_DELTA || obs.cost < MODEL_CAP_MIN_COST_USD) continue;
      const liveCap = obs.cost / obs.delta;
      if (!Number.isFinite(liveCap) || liveCap < 5 || liveCap > 50_000) continue;
      const base = bases[label];
      let next;
      if (base && obs.cost < 2.0) {
        const w = obs.cost / (obs.cost + Math.min(4, base.weight));
        next = {
          estimateUsd: base.estimateUsd * (1 - w) + liveCap * w,
          weight: Math.min(20, base.weight + obs.cost)
        };
      } else {
        next = { estimateUsd: liveCap, weight: Math.min(20, obs.cost) };
      }
      nextState[label] = cycle != null ? { ...next, cycleStartMs: nextState[label]?.cycleStartMs ?? cycle, base: base || null } : next;
    }
  }
  const list = Object.entries(nextState)
    .map(([model, v]) => ({ model, estimateUsd: Math.round(v.estimateUsd * 100) / 100 }))
    .sort((a, b) => a.estimateUsd - b.estimateUsd);
  return { state: nextState, list };
}
