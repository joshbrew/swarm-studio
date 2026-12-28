import { writeFileSync } from 'node:fs';
import { check } from './guards.mjs';

// Called from a trusted check, using the host's existing Playwright page.
// Only aggregate timings and counts leave the page. No DOM snapshots or input values.
export async function tracePage(
  page,
  {
    widths = [390, 1280],
    height = 844,
    steps = {},
    reset,
    analyze,
    output = process.env.SWARM_METRICS,
  } = {},
) {
  check(
    Array.isArray(widths) &&
      widths.length > 0 &&
      widths.length <= 8 &&
      widths.every((n) => Number.isInteger(n) && n >= 240 && n <= 4096),
    'Choose up to eight widths.',
  );
  const original = page.viewportSize(),
    metrics = { overflow: 0, missingNames: 0, missingAlt: 0 },
    events = [];
  const frame = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
        ),
    );
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height });
      await reset?.(page, width);
      await frame();
      const audit = async () => {
        const scores = await page.evaluate(() => {
          const all = (selector) =>
            [...document.querySelectorAll(selector)].filter(
              (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden',
            );
          const named = (el) =>
            el.getAttribute('aria-label')?.trim() ||
            el
              .getAttribute('aria-labelledby')
              ?.split(/\s+/)
              .some((id) => document.getElementById(id)?.textContent.trim()) ||
            el.innerText?.trim() ||
            el.title?.trim() ||
            el.labels?.length ||
            el.querySelector('img[alt]:not([alt=""])') ||
            (['submit', 'button', 'reset'].includes(el.type) && el.value);
          return {
            overflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
            missingAlt: all('img:not([alt])').length,
            missingNames: all(
              'button,a[href],input:not([type=hidden]),select,textarea,[role=button]',
            ).filter((el) => !named(el)).length,
          };
        });
        if (analyze) scores.violations = await analyze(page);
        for (const [key, n] of Object.entries(scores)) {
          check(Number.isFinite(n) && n >= 0, 'Invalid browser measurement.');
          metrics[key] = Math.max(metrics[key] || 0, n);
        }
        return scores;
      };
      events.push({ width, stage: 'initial', ...(await audit()) });
      for (const [stage, step] of Object.entries(steps)) {
        check(/^[a-zA-Z][a-zA-Z0-9_]{0,32}$/.test(stage), 'Choose short interaction names.');
        const start = performance.now();
        await step(page, width);
        await frame();
        const elapsed = Math.round((performance.now() - start) * 100) / 100;
        metrics[stage + 'Ms'] = Math.max(metrics[stage + 'Ms'] || 0, elapsed);
        metrics[stage + '_' + width + 'Ms'] = elapsed;
        events.push({ width, stage, elapsed, ...(await audit()) });
      }
    }
  } finally {
    if (original) await page.setViewportSize(original);
  }
  if (output) writeFileSync(output, JSON.stringify(metrics), { flag: 'wx', mode: 0o600 });
  return { events, metrics };
}
