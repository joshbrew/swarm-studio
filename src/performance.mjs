import { setTimeout as sleep } from 'node:timers/promises';

// Shared per endpoint and credential alias within a workspace.
export class Gates {
  lanes = new Map();
  failures = new Map();
  breakerId(p) {
    return JSON.stringify([laneId(p), p.model]);
  }
  cooldown(p) {
    return Math.max(0, (this.failures.get(this.breakerId(p))?.until || 0) - Date.now());
  }
  failed(p, error) {
    if (error?.rejected && ![429, 404].includes(error.status)) return;
    const key = this.breakerId(p),
      now = Date.now(),
      prev = this.failures.get(key);
    const count = prev && now - prev.at < 120000 ? prev.count + 1 : 1;
    this.failures.set(key, { at: now, count, until: count >= 3 ? now + 60000 : 0 });
  }
  success(p) {
    this.failures.delete(this.breakerId(p));
  }
  ready(p) {
    const lane = this.lanes.get(laneId(p));
    return (
      !this.cooldown(p) &&
      !(lane?.active >= p.parallel) &&
      !(lane?.starts.filter((t) => Date.now() - t < 60000).length >= p.rpm)
    );
  }
  take(jobs, profiles, rolling = false) {
    // No extra work enters the approved set. A free slot can bypass a busy lane.
    const i = jobs.findIndex((j) => this.ready(profiles.find((p) => p.name === j.profile)));
    if (rolling && i < 0) {
      const available = jobs.findIndex((j) => {
        const p = profiles.find((x) => x.name === j.profile);
        return [p, ...(p.chain || [])].some((q) => !this.cooldown(q));
      });
      if (available < 0) return;
      return jobs.splice(available, 1)[0];
    }
    return jobs.splice(Math.max(0, i), 1)[0];
  }
  async enter(p, signal) {
    if (!p.rpm && !p.parallel) return () => {};
    const key = JSON.stringify([p.type, p.url, p.keyEnv]);
    let lane = this.lanes.get(key);
    if (!lane) this.lanes.set(key, (lane = { active: 0, starts: [] }));
    while (true) {
      signal.throwIfAborted();
      const now = Date.now();
      lane.starts = lane.starts.filter((t) => now - t < 60000);
      const wait =
        lane.starts.length >= p.rpm ? lane.starts[0] + 60000 - now : lane.active >= p.parallel ? 80 : 0;
      if (!wait) break;
      await sleep(wait, null, { signal });
    }
    lane.active++;
    if (p.rpm) lane.starts.push(Date.now());
    return () => {
      lane.active--;
    };
  }
}
export function metrics(entries) {
  const groups = new Map();
  for (const e of entries) {
    if (!e.model) continue;
    const key = JSON.stringify([e.model, e.area]);
    if (!groups.has(key))
      groups.set(key, {
        model: e.model,
        area: e.area,
        runs: 0,
        used: 0,
        held: 0,
        accepted: 0,
        rejected: 0,
        revised: 0,
        recovered: 0,
        elapsed: 0,
        savedBytes: 0,
        requests: 0,
      });
    const row = groups.get(key);
    row.runs++;
    row[e.held ? 'held' : 'used'] += e.amount;
    row.accepted += Number(e.outcome === 'applied');
    row.rejected += Number(['rejected', 'changes'].includes(e.outcome));
    row.revised += Number(!!e.revisions);
    row.recovered += Number(!!e.revisions && ['accepted', 'applied'].includes(e.outcome));
    row.elapsed += e.elapsed || 0;
    row.savedBytes += e.savedBytes || 0;
    row.requests += e.requests || 0;
  }
  return [...groups.values()].map((r) => ({
    ...r,
    costPerChange: r.accepted ? Math.round(r.used / r.accepted) : null,
    rejectionRate: r.rejected / r.runs,
    retrySuccess: r.revised ? r.recovered / r.revised : null,
    averageMs: Math.round(r.elapsed / r.runs),
  }));
}
export function progress(run, state) {
  if (!run) return null;
  if (run.modelCount)
    return {
      finished: state.ledger.filter((e) => e.batch === run.batch && e.outcome).length,
      total: run.modelCount,
      stage: run.stage,
      etaMs: null,
    };
  const active = new Set(
    state.tasks.filter((t) => ['running', 'waiting'].includes(t.status)).map((t) => t.id),
  );
  const finished = run.ids.filter((id) => !active.has(id)).length;
  const durations = state.ledger.filter((e) => e.elapsed && e.area !== 'Batch review').slice(-20);
  const average = durations.reduce((sum, e) => sum + e.elapsed, 0) / durations.length;
  const remaining = run.ids.length - finished;
  return {
    finished,
    total: run.ids.length,
    stage: run.stage,
    etaMs:
      run.trial || !remaining || !average
        ? null
        : Math.round(
            average * Math.ceil(remaining / (run.limit || run.workers || state.settings.parallel)),
          ),
  };
}

export const laneId = (p) => JSON.stringify([p.type, p.url, p.keyEnv]);
// Plan around independent provider lanes. Reserve every task even when dispatched in waves.
export function allocate(jobs, profiles, limit, amount, available) {
  const lanes = new Map(),
    reasons = [];
  for (const job of jobs) {
    const p = profiles.find((x) => x.name === job.profile),
      k = laneId(p);
    const lane = lanes.get(k) || { limit: Infinity, count: 0 };
    lane.limit = Math.min(lane.limit, p.parallel ?? Infinity, p.rpm ?? Infinity);
    lane.count++;
    lanes.set(k, lane);
  }
  let workers = Math.min(limit, jobs.length);
  const capacity = [...lanes.values()].reduce((sum, l) => sum + Math.min(l.count, l.limit), 0);
  if (capacity < workers) {
    workers = capacity;
    reasons.push('Provider capacity');
  }
  if (amount > 0 && amount >= available * 0.85 && workers > 1) {
    workers = Math.ceil(workers / 2);
    reasons.push('Near the spending limit');
  }
  const heavy = jobs.filter((j) => j.inputBytes.editingBeforeLookups >= 96000).length;
  if (heavy && workers > 1) {
    workers = Math.max(1, workers - Math.min(heavy, Math.floor(workers / 2)));
    reasons.push('Large inputs');
  }
  return { workers, reasons };
}
export function dispatch(jobs, profiles) {
  const lanes = new Map();
  for (const j of jobs) {
    const k = laneId(profiles.find((p) => p.name === j.profile));
    if (!lanes.has(k)) lanes.set(k, []);
    lanes.get(k).push(j);
  }
  const sorted = [];
  while (sorted.length < jobs.length)
    for (const q of lanes.values()) if (q.length) sorted.push(q.shift());
  return sorted;
}
