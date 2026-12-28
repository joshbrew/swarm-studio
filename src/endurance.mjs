import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Manager } from './manager.mjs';
import { check } from './guards.mjs';

// A private fixture, no project input, network worker, keys or operator files.
export async function endurance(rounds = 100) {
  check(Number.isSafeInteger(rounds) && rounds >= 4 && rounds <= 10000, 'Use 4–10000 rounds.');
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'studio-endurance-')));
  const started = Date.now(),
    stats = { rounds, completed: 0, declined: 0, cancelled: 0, budgetStops: 0, restarts: 0, crashes: 0 };
  try {
    for (let i = 0; i < rounds; i++) {
      const root = join(top, String(i)),
        mode = i % 4;
      mkdirSync(join(root, 'src'), { recursive: true });
      const file = join(root, 'src/a.js'),
        text = 'export const ok=true;\n';
      writeFileSync(file, text);
      const config = {
        limits: { monthly: mode === 3 ? 0.01 : 10, parallel: 1 },
        providers: {
          default: { type: 'compatible', model: 'simulation', rates: [10, 20], keyEnv: null },
        },
        tasks: [
          { id: 'sample', title: 'Verify a boolean', brief: 'Check the boolean.', files: ['src/a.js'] },
        ],
      };
      writeFileSync(join(root, 'swarm.config.json'), JSON.stringify(config));
      let calls = 0;
      const m = new Manager(root, {
        env: {},
        worker: async (_, body, signal) => {
          calls++;
          if (mode === 1)
            throw Object.assign(Error('Offline provider declined'), { rejected: true, status: 429 });
          if (mode === 2) {
            m.stop();
            signal.throwIfAborted();
          }
          return {
            usage: { input_tokens: 50, output_tokens: 20 },
            text: JSON.stringify({ summary: 'Checked', checks: [], edits: [] }),
          };
        },
      });
      try {
        const ids = ['sample'],
          plan = m.plan(ids, false);
        const start = () => m.start({ ids, trial: false, token: plan.token });
        if (mode === 3) {
          let refused = false;
          try {
            start();
          } catch (e) {
            refused = /monthly limits/.test(e.message);
          }
          check(refused && !calls && !plan.enough && !m.state.ledger.length, 'Budget stop failed.');
          stats.budgetStops++;
        } else {
          start();
          await m.finished;
          const entry = m.state.ledger[0];
          check(
            calls === 1 &&
              entry.held === (mode === 2) &&
              m.task('sample').status === ['review', 'failed', 'stopped'][mode],
            'Unexpected simulated outcome.',
          );
          stats[['completed', 'declined', 'cancelled'][mode]]++;
        }
      } finally {
        m.close();
      }
      if (mode === 0 && i % 100 === 0) {
        const src =
          'import {Manager} from ' +
          JSON.stringify(new URL('./manager.mjs', import.meta.url).href) +
          ';const m=new Manager(process.cwd(),{env:{},worker:async()=>process.exit(86)});const ids=["sample"];m.start({ids,trial:false,token:m.plan(ids,false).token});await m.finished;';
        // Use a fresh queue for the hard exit so earlier reviews stay untouched.
        const crash = join(root, 'crash');
        mkdirSync(join(crash, 'src'), { recursive: true });
        writeFileSync(join(crash, 'src/a.js'), text);
        writeFileSync(join(crash, 'swarm.config.json'), JSON.stringify(config));
        const child = spawnSync(process.execPath, ['--input-type=module', '-e', src], {
          cwd: crash,
          env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
          windowsHide: true,
          timeout: 20000,
        });
        check(child.status === 86, 'Crash fixture did not reach dispatch.');
        const opened = new Manager(crash, { env: {} });
        try {
          check(
            opened.state.lastRecovery?.held === 1 &&
              opened.budget().held > 0 &&
              opened.task('sample').status === 'stopped',
            'Lost interrupted charge.',
          );
          stats.crashes++;
        } finally {
          opened.close();
        }
      }
      const reopened = new Manager(root, { env: {} });
      try {
        check(
          !reopened.run &&
            calls === (mode === 3 ? 0 : 1) &&
            readFileSync(file, 'utf8') === text &&
            reopened.state.ledger.length === calls &&
            !!reopened.budget().held === (mode === 2),
          'Unexpected restart state.',
        );
        stats.restarts++;
      } finally {
        reopened.close();
      }
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
    return { ...stats, elapsedMs: Date.now() - started };
  } finally {
    rmSync(top, { recursive: true, force: true, maxRetries: 3 });
  }
}
