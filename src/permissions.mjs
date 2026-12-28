import { check } from './guards.mjs';

const stages = ['search', 'refine', 'edits', 'review', 'integration', 'audit'];
export function permissions(spec, type, url) {
  if (spec === undefined) return;
  check(
    spec &&
      typeof spec === 'object' &&
      !Array.isArray(spec) &&
      Object.keys(spec).every((k) =>
        ['stages', 'tools', 'network', 'monthlyUSD', 'requestUSD'].includes(k),
      ),
    'Invalid permissions. Use stages, tools, network, monthlyUSD or requestUSD.',
  );
  const { network = 'provider', tools, stages: allowed = stages } = spec;
  check(
    ['provider', 'loopback'].includes(network) &&
      (network !== 'loopback' ||
        (type === 'compatible' && ['127.0.0.1', '[::1]'].includes(new URL(url).hostname))),
    'Loopback profiles need a numeric local endpoint.',
  );
  for (const cap of [spec.requestUSD, spec.monthlyUSD])
    check(
      cap === undefined ||
        (Number.isFinite(cap) && cap >= 0 && Number.isSafeInteger(Math.round(cap * 1e6))),
      'Invalid profile allowance.',
    );
  check(
    Array.isArray(allowed) &&
      allowed.every((s) => stages.includes(s)) &&
      (tools === undefined ||
        (Array.isArray(tools) && tools.every((t) => typeof t === 'string' && /^[\w-]{1,60}$/.test(t)))),
    'Invalid stage or context tool.',
  );
  return { ...spec, network, stages: allowed };
}
export function allowStage(p, stage) {
  check(
    !p.permissions || p.permissions.stages.includes(stage),
    'Profile ' + p.name + ' cannot perform ' + stage + '.',
  );
}
export function allowTools(profiles, name) {
  return profiles.every((p) => !p.permissions?.tools || p.permissions.tools.includes(name));
}
export function spendFor(rows, name, month) {
  let used = 0;
  for (const row of rows) {
    if (row.month !== month) continue;
    let known = 0;
    for (const u of row.usage || []) {
      known += u.amount;
      if ((u.profile ?? row.profile) === name) used += u.amount;
    }
    if ((row.pending?.profile ?? row.adjusted?.profile ?? row.profile) === name)
      used += row.pending?.reserved ?? Math.max(0, row.amount - known);
  }
  return used;
}
export function authorizeCall(m, entry, p, stage, reserve) {
  allowStage(p, stage.replace(/^swarm_/, ''));
  const rule = p.permissions;
  if (!rule) return;
  check(reserve <= Math.round((rule.requestUSD ?? Infinity) * 1e6), 'Profile request limit exceeded.');
  if (rule.monthlyUSD !== undefined) {
    const previous = spendFor(
      m.state.ledger.filter((r) => r !== entry),
      p.name,
      entry.month,
    );
    const current = entry.usage.reduce((sum, u) => sum + (u.profile === p.name ? u.amount : 0), 0);
    check(
      reserve + previous + current <= Math.round(rule.monthlyUSD * 1e6),
      'Profile monthly limit exceeded.',
    );
  }
}
