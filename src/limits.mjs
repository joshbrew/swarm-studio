import { costBook } from './families.mjs';
import { month } from './execution.mjs';
import { check } from './proposals.mjs';

// Revisions, comparisons, retries and equal shares of batch review count toward each task.
export const taskBook = (m) => costBook(m, month());
export function taskBalance(m, t) {
  return taskBook(m).balance(t);
}
export function connectLimits(managers, monthly, poolLeft) {
  const saved = () => Math.min(...managers.map((m) => m.state.settings.overall ?? Infinity));
  const maximum = () =>
    Math.min(
      monthly ?? Infinity,
      Number.isFinite(saved())
        ? saved()
        : monthly === undefined && managers.length > 1 && !poolLeft
          ? 100
          : Infinity,
      managers[0].pool?.limit() ?? Infinity,
    );
  const left = (target) =>
    Math.max(
      0,
      Math.min(
        poolLeft?.(target) ?? Infinity,
        Math.round(maximum() * 1e6) -
          managers.reduce((n, m) => {
            const { used, held } = m.budget();
            const queued = m.run && !m.run.trial ? m.run.jobs.reduce((s, j) => s + j.amount, 0) : 0;
            return n + used + held + queued + (m.rolling?.future ?? 0);
          }, 0),
      ),
    );
  for (const m of managers) {
    m.overall = () => (Number.isFinite(maximum()) ? maximum() : undefined);
    m.sharedLeft = () => (Number.isFinite(maximum()) ? left(m) : undefined);
    m.ceiling = () => Math.min(monthly ?? Infinity, m.pool?.limit() ?? Infinity);
    m.setOverall = (value) => {
      check(
        !managers.some((p) => p.run || p.rechecking),
        'Finish active runs before changing the shared budget.',
      );
      check(value <= m.ceiling(), 'This exceeds the configured workspace or budget file limit.');
      for (const other of managers)
        if (other !== m) {
          other.state.settings.overall = value;
          other.save('Updated workspace budget');
        }
    };
  }
}
