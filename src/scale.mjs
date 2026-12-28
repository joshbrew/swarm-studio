import { select } from './rolling.mjs';
import { dispatchBatch } from './coordination.mjs';
import { Gates } from './performance.mjs';
import { check } from './guards.mjs';

// Exercise the production selector, admission and refill loop without network or disk.
export async function scaleBenchmark(sizes = [100, 1000, 10000]) {
  const results = [];
  for (const size of sizes) {
    const start = performance.now(),
      workers = 16;
    const tasks = Array.from({ length: size }, (_, i) => ({
      id: 'agent-' + i,
      phase: 'work',
      area: 'Product/team-' + (i % 10),
      priority: 1 + (i % 5),
      status: 'queued',
      files: ['src/' + i + '.ts'],
    }));
    const opts = {
      teams: new Map([['Product', size * 1000]]),
      total: size * 1000,
      remaining: () => 1000,
      groupSize: Infinity,
      estimate: (t) => ({ id: t.id, amount: 1000, profile: 'sim' }),
    };
    const plan = select(tasks, 'work', opts);
    const seen = new Set(),
      run = { batch: 'bench', jobs: plan.groups[0].jobs, rolling: true, workers };
    let active = 0,
      peak = 0;
    const admitted = performance.now();
    const host = {
      project: {},
      profiles: [{ name: 'sim', type: 'compatible' }],
      state: { ledger: [] },
      gates: new Gates(),
      async execute(job) {
        check(!seen.has(job.id), 'Duplicate assignment.');
        seen.add(job.id);
        peak = Math.max(++active, peak);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        host.state.ledger.push({ task: job.id, batch: 'bench', elapsed: 1, outcome: 'review' });
      },
    };
    await dispatchBatch(host, run, () => undefined);
    check(
      seen.size === size && !active && peak === workers && plan.amount === opts.total,
      'Unexpected dispatch or reservation.',
    );
    results.push({
      assignments: size,
      completed: seen.size,
      peak,
      selectionMs: +(admitted - start).toFixed(2),
      dispatchMs: +(performance.now() - admitted).toFixed(2),
      simulatedReserveUSD: plan.amount / 1e6,
    });
  }
  return { offline: true, scope: 'In-memory selection and dispatch only', results };
}

export async function stress(rounds = 200) {
  check(Number.isSafeInteger(rounds) && rounds > 0, 'Choose a positive round count.');
  const start = performance.now();
  let completed = 0,
    slowestMs = 0;
  for (let i = 0; i < rounds; i++) {
    const [row] = (await scaleBenchmark([10000])).results;
    completed += row.completed;
    slowestMs = Math.max(slowestMs, row.selectionMs + row.dispatchMs);
  }
  return {
    offline: true,
    rounds,
    completed,
    slowestMs,
    elapsedMs: Math.round(performance.now() - start),
    scope: 'Real selector and dispatcher, simulated workers, no disk or network',
  };
}
