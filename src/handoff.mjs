import { check, snapshot } from './proposals.mjs';

// Use only persisted state. In-flight calls can have unsaved scheduling decisions,
// so defer workspace recommendations while any project is busy.
export function nextBatches(managers) {
  const busy = managers.some(
    (m) => m.run || m.state.tasks.some((t) => ['running', 'waiting', 'checking'].includes(t.status)),
  );
  let remaining = managers[0].sharedLeft?.() ?? Infinity;
  return managers.map((m) => {
    const { tasks, settings, revision } = m.state;
    const { used, held, left } = m.budget();
    const counts = {};
    const attention = [];
    let attentionCount = 0;
    for (const t of tasks) {
      counts[t.status] = (counts[t.status] || 0) + 1;
      if (
        ['review', 'changes', 'failed', 'stopped', 'running', 'waiting', 'checking'].includes(t.status)
      ) {
        attentionCount++;
        if (attention.length < 12) attention.push({ id: t.id, status: t.status, title: t.title });
      }
    }
    const suggestion = busy ? { jobs: [], blocked: [], amount: 0 } : m.suggest(remaining);
    remaining -= suggestion.amount;
    return {
      name: m.project.name,
      revision,
      resume: m.state.resume?.filter((id) => ['queued', 'stopped'].includes(m.task(id).status)),
      phase: suggestion.phase,
      counts,
      attention,
      moreAttention: attentionCount - attention.length,
      missingKeys: m.missingKeys(),
      missingModels: m.missingModels(),
      busy,
      budgetUSD: {
        used: used / 1e6,
        held: held / 1e6,
        projectLeft: left / 1e6,
        runCap: settings.cap,
        suggested: suggestion.amount / 1e6,
        sharedAfter: Number.isFinite(remaining) ? remaining / 1e6 : undefined,
      },
      batch: suggestion.jobs,
      blocked: suggestion.blocked.slice(0, 12),
      moreBlocked: Math.max(0, suggestion.blocked.length - 12),
    };
  });
}

export function pendingReviews(m, id) {
  const tasks = m.state.tasks.filter(
    (t) => ['review', 'changes'].includes(t.status) && (id === undefined || t.id === id),
  );
  const pending = tasks.map((t) => {
    const { proposal, reports = [], hashes, policy, checks, history } = m.readArtifact(t.attempt);
    const result = {
      task: t.id,
      title: t.title,
      status: t.status,
      proposal,
      reports,
      hashes,
      policy,
      checks,
      history,
      batch: t.batch,
    };
    if (id === undefined) return result;
    let sources;
    try {
      sources = m.scope(t);
    } catch {
      return { ...result, sourceStatus: 'unavailable' };
    }
    const current = JSON.stringify(snapshot(sources)) === JSON.stringify(hashes);
    return {
      ...result,
      assignment: t.brief,
      sourceStatus: current ? 'current' : 'changed',
      locations: current
        ? proposal.edits.map(({ file, before }) => {
            check(sources.has(file) && typeof before === 'string', 'Invalid saved edit.');
            const text = sources.get(file).replaceAll('\r\n', '\n');
            const match = before.replaceAll('\r\n', '\n');
            const start = text.indexOf(match);
            check(start >= 0 && start === text.lastIndexOf(match), 'No unique match for this edit.');
            const line = text.slice(0, start).split('\n').length;
            return { file, line, end: line + match.split('\n').length - 1 };
          })
        : undefined,
    };
  });
  return { name: m.project.name, pending };
}
