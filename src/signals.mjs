import { inherit } from './families.mjs';
import { runs } from './advisor.mjs';
import { nextSteps } from './strategy.mjs';
import { inbox, propose } from './exchange.mjs';
import { taskBalance } from './limits.mjs';
import { outcomes } from './outcomes.mjs';
import { simulateBudget } from './readiness.mjs';
import { balances, lineage, teamReport } from './teams.mjs';
import { duplicates } from './planning.mjs';
import { month } from './execution.mjs';

const topic = (text) =>
  [...new Set((text || '').toLowerCase().match(/[a-z0-9]+/g) || [])].sort().join(' ');
export function overlaps(tasks) {
  const open = tasks.filter((t) => !['accepted', 'applied', 'skipped'].includes(t.status));
  const groups = new Map();
  for (const t of open) {
    const key = topic(t.contextGroup || t.brief);
    if (key.length < 12) continue;
    const ids = groups.get(key) ?? [];
    if (ids.length < 10) ids.push(t.id);
    groups.set(key, ids);
  }
  return {
    duplicates: duplicates(open).slice(0, 20),
    sharedResearch: [...groups.values()].filter((ids) => ids.length > 1).slice(0, 20),
  };
}

// Suggestions are strictly drafts, scoped to the originating files. Never dispatch from a model response.
export function followups(m, t, proposal) {
  if (!m.project.draftFollowups) return;
  const suggestions = (proposal.checks || []).filter((c) => /^follow-up:\s*\S/i.test(c)).slice(0, 2);
  if (!suggestions.length) return;
  const left = balances(m);
  const available = Math.min(
    ...lineage(t.area).map((a) => left.get(a) ?? Infinity),
    taskBalance(m, t),
    m.budget().left,
    m.sharedLeft?.() ?? Infinity,
    Math.round(1e6 * m.state.settings.cap),
  );
  const maxUSD = Math.floor(available / suggestions.length) / 1e6;
  if (maxUSD < 0.01) return;
  const seen = new Set([...m.state.tasks, ...inbox(m).map((d) => d.task)].map((t) => topic(t.brief)));
  for (const s of suggestions) {
    const brief = s.slice(s.indexOf(':') + 1).trim();
    if (seen.has(topic(brief))) continue;
    seen.add(topic(brief));
    try {
      propose(
        m,
        {
          title: brief.slice(0, 85),
          brief,
          area: t.area,
          phase: t.phase,
          files: t.files,
          after: [t.id],
          maxUSD,
        },
        inherit(t),
      );
    } catch {
      m.state.activity.unshift({ at: Date.now(), event: 'Follow-up needs manual review for ' + t.id });
    }
  }
}

export function pulse(m) {
  const teams = teamReport(m),
    byName = new Map(teams.map((x) => [x.area, x]));
  for (const r of m.state.ledger) {
    if (r.month !== month()) continue;
    const areas = r.teams?.length ? r.teams : [r.team || r.area];
    for (let i = 0; i < areas.length; i++) {
      let a = areas[i];
      const cost = Math.floor(r.amount / areas.length) + Number(i < r.amount % areas.length);
      while (a) {
        const team = byName.get(a);
        if (team) {
          const k = r.held ? 'held' : 'used';
          team[k] = (team[k] || 0) + cost;
        }
        const slash = a.lastIndexOf('/');
        if (slash < 0) break;
        a = a.slice(0, slash);
      }
    }
  }
  return teams;
}

export function summary(m) {
  const tasks = m.state.tasks,
    stats = outcomes(m);
  const teams = pulse(m);
  const plan = nextSteps(m);
  const last = runs(m.state.ledger)[0];
  const latestRun =
    last &&
    [
      'Latest batch covered ' + last.tasks + (last.tasks === 1 ? ' task.' : ' tasks.'),
      last.applied && last.applied + ' applied.',
      last.accepted && last.accepted + ' accepted without edits.',
      last.inReview && last.inReview + ' awaiting review.',
      last.blocked && last.blocked + ' blocked, declined or reverted.',
      last.stopped && last.stopped + ' stopped.',
      last.failedChecks && last.failedChecks + ' failed checks.',
      last.held && 'Some charges are unresolved.',
    ]
      .filter(Boolean)
      .join(' ');
  const open = tasks.filter((t) => t.status === 'queued').length;
  const attention = tasks.filter((t) => ['failed', 'stopped', 'changes', 'review'].includes(t.status));
  const cost = stats.verified >= 3 ? stats.perVerified : null;
  const scenarios = simulateBudget(m, [10, 50, 100]).map(({ budgetUSD, ids, reservedUSD }) => ({
    budgetUSD,
    readyWithinBudget: ids.length,
    reservedUSD,
    estimatedVerified:
      cost === null
        ? null
        : cost === 0
          ? open
          : Math.min(open, Math.floor(Math.min(budgetUSD * 1e6, stats.remaining) / cost)),
  }));
  return {
    plan,
    latestRun,
    headline:
      stats.verified +
      ' verified edits this month. ' +
      open +
      ' tasks queued. ' +
      attention.length +
      ' need attention. ' +
      plan.action,
    month: stats.month,
    spentUSD: stats.used / 1e6,
    heldUSD: stats.held / 1e6,
    availableUSD: stats.remaining / 1e6,
    verified: stats.verified,
    queued: open,
    attentionCount: attention.length,
    attention: attention.slice(0, 20).map(({ id, title, status }) => ({ id, title, status })),
    recentChanges: tasks
      .filter((t) => t.status === 'applied')
      .sort((a, b) => (b.appliedAt || 0) - (a.appliedAt || 0))
      .slice(0, 8)
      .map(({ id, title, shared }) => ({ id, title, summary: shared })),
    drafts: inbox(m).length,
    scenarios,
    forecastBasis:
      'Ready counts use up to 200 queued tasks and current caps. Expected completions use monthly cost per verified edit after three verified edits and no holds. They assume similar work and unlocked dependencies.',
    ...overlaps(tasks),
    teamCount: teams.length,
    teams: teams.slice(0, 50),
    policies: m.project.policies || [],
  };
}
