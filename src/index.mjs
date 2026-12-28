export { credentialStore } from './credentials.mjs';
export { runAnalysis } from './run-analysis.mjs';
export { completion } from './completion.mjs';
export { hostPool, serveRequest } from './hosts.mjs';
export { receipts } from './receipts.mjs';
export { interview } from './intent.mjs';
export { endurance } from './endurance.mjs';
export { nextSteps } from './strategy.mjs';
export { billingPreview } from './activity.mjs';
export { stress } from './scale.mjs';
export { summary, pulse } from './signals.mjs';
import { month } from './execution.mjs';
import { connectLimits } from './limits.mjs';
import { distribute } from './outcomes.mjs';
import { attachBudget } from './budget.mjs';
export { setBudget } from './budget.mjs';
import { Gates } from './performance.mjs';
export { decompose, template } from './workflow.mjs';
import { realpathSync } from 'node:fs';
import { Manager } from './manager.mjs';
import { check } from './proposals.mjs';
import { validMoney } from './project.mjs';
export { Manager };
export { rollingStatus, prepareRolling } from './rolling.mjs';
export { scaleBenchmark } from './scale.mjs';
export { tracePage } from './browser.mjs';
export { readiness, simulateBudget, projectBench } from './readiness.mjs';
export { symbol } from './navigation.mjs';
export { briefing, efficiency, conflicts } from './insights.mjs';
export { exportBundle, restoreBundle } from './portable.mjs';
export { forecast, duplicates } from './planning.mjs';
export { health, handoff, report, choices, calibration } from './activity.mjs';
export { nextBatches, pendingReviews } from './handoff.mjs';
export { estimateJob } from './manager.mjs';
export { consoleServer } from './server.mjs';
export { projectConfig, fileCatalog } from './project.mjs';
export { providerProfiles, generate, wireRequest, normalizeResponse } from './providers.mjs';

export function workspace(
  paths,
  {
    monthly,
    budgetFile,
    credentials,
    studio,
    env = process.env,
    extensions,
    git,
    record,
    worker,
    checks,
    queueOnly,
    inspect = false,
  } = {},
) {
  budgetFile ??= env.SWARM_BUDGET_FILE;
  const roots = paths.map((p) => realpathSync(p));
  check(roots.length && new Set(roots).size === roots.length, 'Choose distinct project folders.');

  check(monthly === undefined || validMoney(monthly), 'Choose a valid shared monthly allowance.');
  check(!checks || roots.length === 1, 'Launch trusted checks with one project at a time.');
  const gates = new Gates();
  const sharedOutlines = roots.length > 1 ? new Map() : undefined;
  const managers = [];
  let poolLeft;
  try {
    for (const root of roots)
      managers.push(
        new Manager(root, {
          sharedOutlines,
          credentials,
          studio,
          env,
          extensions,
          git,
          record,
          worker,
          inspect,
          gates,
          checks,
          queueOnly,
        }),
      );
    check(
      budgetFile || !managers.some((m) => m.project.department),
      'Use the shared budget file for departments.',
    );
    if (budgetFile) poolLeft = attachBudget(managers, budgetFile, inspect);
    else
      check(
        !managers.some((m) => m.state.poolId),
        'Supply the existing --budget-file for this project.',
      );
  } catch (e) {
    for (const m of managers) m.close();
    throw e;
  }
  connectLimits(managers, monthly, poolLeft);
  if (managers.length > 1)
    for (const m of managers)
      m.share = () => distribute(managers, m.sharedLeft?.() ?? Infinity).get(m) ?? 0;
  for (const m of managers)
    m.portfolio = () =>
      managers.map((p) => ({
        id: p.project.id,
        name: p.project.name,
        settings: p.state.settings,
        budget: p.budget(),
        done: p.state.tasks.filter((t) => ['applied', 'accepted'].includes(t.status)).length,
        total: p.state.tasks.length,
        blocked: p.state.tasks.filter((t) => ['failed', 'changes', 'stopped'].includes(t.status)).length,
        review: p.state.tasks.filter((t) => t.status === 'review').length,
        verified: p.state.ledger.filter(
          (e) => e.month === month() && e.verified && e.outcome === 'applied',
        ).length,
      }));
  const get = (id) => (id === undefined ? managers[0] : managers.find((m) => m.project.id === id));
  if (managers.length > 1)
    get.projects = () =>
      managers.map((m) => ({ id: m.project.id, name: m.project.name, running: !!m.run }));
  get.revision = () =>
    managers.map((m) => m.state.revision).join('.') +
    (poolLeft ? '@' + poolLeft() + '@' + managers[0].pool.limit() : '');
  get.managers = managers;
  get.stopAll = () => {
    const active = managers.filter((m) => m.run);
    let failures = 0;
    for (const m of active)
      try {
        m.stop();
      } catch {
        failures++;
      }
    check(!failures, 'Cancellation requested. Check project logs for missing stop records.');
    return { requested: active.length };
  };
  for (const m of managers) m.stopAll = get.stopAll;
  get.close = () => {
    for (const m of managers) m.close();
  };
  return get;
}
