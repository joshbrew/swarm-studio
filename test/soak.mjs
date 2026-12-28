// A fixed-duration run with periodic crashes in disposable projects. No credentials or API traffic.
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { load } from './load.mjs';
import { endurance } from '../src/endurance.mjs';
const minutes = Number(process.argv[2] ?? 120),
  interval = Number(process.argv[3] ?? 30);
assert.ok(Number.isFinite(minutes) && minutes > 0 && minutes <= 1440);
assert.ok(Number.isFinite(interval) && interval >= 0 && interval <= 300);
const start = performance.now(),
  duration = minutes * 60000;
let rounds = 0,
  tasks = 0,
  crashes = 0,
  restarts = 0,
  peakRss = 0,
  firstHeap,
  lastHeap;
const samples = [];
do {
  const tick = performance.now();
  const [stats] = await load(40);
  if (rounds % 10 === 0) {
    const drill = await endurance(4);
    crashes += drill.crashes;
    restarts += drill.restarts;
  }
  tasks += stats.size;
  rounds++;
  restarts++;
  global.gc?.();
  const { rss, heapUsed } = process.memoryUsage();
  lastHeap = heapUsed;
  firstHeap ??= heapUsed;
  peakRss = Math.max(peakRss, rss, stats.peakSampledRss);
  samples.push(heapUsed);
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      rounds,
      tasks,
      crashes,
      restarts,
      elapsedMs: Math.round(performance.now() - start),
      heapUsed,
      rss,
      peakRss,
      runMs: stats.runMs,
    }),
  );
  const remaining = duration - (performance.now() - start);
  if (remaining > 0)
    await wait(Math.min(remaining, Math.max(0, interval * 1000 - (performance.now() - tick))));
} while (performance.now() - start < duration);
const window = Math.min(10, Math.floor(rounds / 2));
const mean = (a) => a.reduce((n, v) => n + v, 0) / a.length;
const growth = window
  ? Math.round(mean(samples.slice(-window)) - mean(samples.slice(0, window)))
  : lastHeap - firstHeap;
const warning = rounds >= 20 && growth > 32 * 1024 * 1024;
console.log(
  JSON.stringify({
    complete: true,
    minutes,
    rounds,
    tasks,
    crashes,
    restarts,
    peakRss,
    growth,
    forcedGC: !!global.gc,
    warning,
  }),
);
if (warning) process.exitCode = 1;
