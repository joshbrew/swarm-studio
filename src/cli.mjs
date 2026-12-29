import { localPreference } from './learning.mjs';
import { prepareSource, presets } from './exchange.mjs';
import { readiness, simulateBudget, projectBench } from './readiness.mjs';
import { symbol } from './navigation.mjs';
import { audit } from './audit.mjs';
import { credentialStore } from './credentials.mjs';
import { doctor, benchmark, migrate } from './lab.mjs';
import { architecture, optimize, recipes } from './advisor.mjs';
import { diagnose } from './providers.mjs';
import { setBudget } from './budget.mjs';
import { delegateCLI, headless, replay } from './automation.mjs';
import { briefing } from './insights.mjs';
import { exportBundle, restoreBundle } from './portable.mjs';
import { serve } from './mcp.mjs';
import { forecast } from './planning.mjs';
import { health, handoff, report, choices } from './activity.mjs';
import { integrationCost } from './execution.mjs';
import { bind } from './workflow.mjs';
import { execFile } from 'node:child_process';
import { parseArgs, parseEnv } from 'node:util';
import { resolve, join, dirname } from 'node:path';
import { assistantCommand } from './assistant.mjs';
import { readFileSync, realpathSync, writeFileSync, existsSync } from 'node:fs';
import { nextBatches, pendingReviews } from './handoff.mjs';
import { workspace, consoleServer, projectConfig, fileCatalog, providerProfiles } from './index.mjs';
import { buildIndex } from './context.mjs';
import { estimateJob, workerToolPicker } from './manager.mjs';
import { loadChecks } from './verify.mjs';
import { check, readScope } from './proposals.mjs';

import { rollingCLI, applyCLI, continuousCLI, seriesCLI } from './automation.mjs';
import { studioDefaults, withStudioReview } from './studio-defaults.mjs';
import { hostDrill } from './host-drill.mjs';
import { workerHost } from './hosts.mjs';
import { interview } from './intent.mjs';
import { receipts } from './receipts.mjs';
import { requestStop } from './emergency.mjs';
import { privateDir } from './project.mjs';
import { endurance } from './endurance.mjs';
import { lstatSync } from 'node:fs';
import { stress } from './scale.mjs';
import { scaleBenchmark } from './scale.mjs';
import { rollingStatus, requestPause } from './rolling.mjs';
export function main(args = process.argv.slice(2)) {
  if (assistantCommand(args)) return;
  if (args.length === 2 && args[0] === '--host-drill')
    return hostDrill(args[1].split(','))
      .then((results) => console.log(JSON.stringify(results)))
      .catch(fail);
  if (args.length === 1 && args[0] === '--worker-host')
    return workerHost().catch(() => fail(Error('Worker request failed.')));
  const { values: v, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'confirm-usd': { type: 'string' },
      'continuous-usd': { type: 'string' },
      'series-usd': { type: 'string' },
      'preview-continuous-usd': { type: 'string' },
      'use-project-key': { type: 'boolean' },
      delegate: { type: 'string' },
      canary: { type: 'boolean' },
      run: { type: 'boolean' },
      apply: { type: 'string' },
      'approve-edits': { type: 'string' },
      'stop-all': { type: 'boolean' },
      endurance: { type: 'boolean' },
      completion: { type: 'boolean' },
      replan: { type: 'boolean' },
      billing: { type: 'string' },
      stress: { type: 'boolean' },
      onboard: { type: 'boolean' },
      summary: { type: 'boolean' },
      history: { type: 'boolean' },
      pin: { type: 'string' },
      manifest: { type: 'string' },
      rolling: { type: 'boolean' },
      'pause-rolling': { type: 'boolean' },
      'rolling-status': { type: 'boolean' },
      scale: { type: 'boolean' },
      offline: { type: 'boolean' },
      doctor: { type: 'boolean' },
      'new-file': { type: 'string' },
      presets: { type: 'boolean' },
      'project-benchmark': { type: 'boolean' },
      readiness: { type: 'boolean' },
      simulate: { type: 'string' },
      symbol: { type: 'string' },
      benchmark: { type: 'boolean' },
      'rollback-migration': { type: 'boolean' },
      migrate: { type: 'boolean' },
      audit: { type: 'string' },
      'budget-file': { type: 'string' },
      department: { type: 'string' },
      'set-budget': { type: 'string' },
      recipes: { type: 'boolean' },
      architecture: { type: 'boolean' },
      optimize: { type: 'boolean' },
      diagnose: { type: 'boolean' },
      port: { type: 'string' },
      brief: { type: 'boolean' },
      headless: { type: 'string' },
      approve: { type: 'string' },
      record: { type: 'boolean' },
      replay: { type: 'string' },
      git: { type: 'boolean' },
      bundle: { type: 'string' },
      'restore-bundle': { type: 'string' },
      mcp: { type: 'boolean' },
      'allow-queue': { type: 'boolean' },
      forecast: { type: 'boolean' },
      open: { type: 'boolean' },
      check: { type: 'boolean' },
      rehearse: { type: 'boolean' },
      init: { type: 'boolean' },
      health: { type: 'boolean' },
      report: { type: 'boolean' },
      handoff: { type: 'boolean' },
      reruns: { type: 'boolean' },
      stats: { type: 'boolean' },
      template: { type: 'boolean' },
      checks: { type: 'string' },
      next: { type: 'boolean' },
      task: { type: 'string' },
      reviews: { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
      monthly: { type: 'string' },
      workspace: { type: 'string' },
      'env-file': { type: 'string' },
    },
  });
  if (v.version) {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return console.log(version);
  }
  if (v.help)
    return console.log(
      'Studio defaults: --defaults | --set-defaults none|skip-trial,auto-review,auto-approve,saved-keys\n' +
      'Preview: PROJECT --run [--approve TOKEN --confirm-usd AMOUNT [--approve-edits EDIT_TOKEN]]\n' +
      'Local edits: PROJECT --apply TASK [--approve TOKEN]\n\n' +
      'Offload: PROJECT --delegate JSON (or - for stdin; queues or drafts, no spending)\n' +
      'Worker tools: PROJECT --rolling [--use-project-key] [--checks /trusted/policy.json]\n' +
      'Operator: PROJECT --preview-continuous-usd LIMIT (free) | --continuous-usd LIMIT (starts spending immediately, no edits) [--use-project-key]\n' +
      'Fixed batches: PROJECT --series-usd LIMIT [--use-project-key] [--approve TOKEN --confirm-usd TOTAL]\n' +
      'Start here\n  swarm-studio --instructions     Assistant workflow\n  swarm-studio --guide [section]   List sections or read one\n  swarm-studio --paths            Locate the bundled examples and schema\n  swarm-studio --install-skill    Add the optional Codex skill\n  swarm-studio . --onboard        Inspect the current project\n  swarm-studio . --rehearse       Check the plan locally\n  swarm-studio . --open           Open the console\n\n' +
        'swarm-studio [--version] [--host-drill alias1,alias2] [--onboard | --summary | --history | --manifest BATCH] [--pin HASH] [--completion | --canary [--approve TOKEN] [--confirm-usd AMOUNT] | --stop-all | --billing FILE | --replan | --endurance | --stress | --scale | --rolling [--approve TOKEN] | --rolling-status | --pause-rolling] [--department ID with --set-budget USD] [--offline] [--readiness | --symbol NAME | --simulate USD,USD | --presets | --project-benchmark | --new-file PATH [--approve TOKEN]] [--doctor | --benchmark | --migrate [--approve TOKEN] | --rollback-migration [--approve TOKEN] | --audit BATCH [--approve TOKEN]] [--port NUMBER] [--budget-file PATH] [--set-budget USD] [--git] [--record] [--architecture | --optimize | --recipes | --diagnose | --brief | --headless id,id [--approve TOKEN] | --replay ID] [--bundle FILE | --restore-bundle FILE] [--checks trusted.json] [project ...] [--workspace file.json] [--monthly USD] [--env-file path] [--init | --check | --rehearse | --next | --health | --forecast | --mcp [--allow-queue] | --handoff | --report | --reruns | --stats | --template | --reviews [--task id] | --open]',
    );
  const env = {
    ...(v['env-file'] ? parseEnv(readFileSync(v['env-file'], 'utf8')) : {}),
    ...process.env,
  };
  if (v.offline) env.SWARM_OFFLINE = '1';
  if (v['budget-file']) env.SWARM_BUDGET_FILE = resolve(v['budget-file']);
  let roots = positionals.length ? positionals : ['.'],
    monthly;
  if (v.workspace && !v['restore-bundle']) {
    check(!positionals.length, 'Choose project folders or a workspace manifest.');
    const set = JSON.parse(readFileSync(v.workspace, 'utf8'));
    roots = set.projects.map((p) => resolve(dirname(v.workspace), p));
    monthly = set.monthly;
  }
  if (v.monthly) monthly = Number(v.monthly);
  check(
    [
      v.rolling,
      v.delegate !== undefined,
      v['continuous-usd'] !== undefined,
      v['series-usd'] !== undefined,
      v['preview-continuous-usd'] !== undefined,
      v.run,
      v.apply,
      v.canary,
      v['pause-rolling'],
      v['rolling-status'],
      v.stress,
      v['stop-all'],
      v.endurance,
      v.completion,
      v.replan,
      v.billing,
      v.onboard,
      v.summary,
      v.history,
      v.manifest,
      v.scale,
      v.readiness,
      v.presets,
      v['project-benchmark'],
      v.simulate,
      v.symbol,
      v['new-file'],
      v.doctor,
      v.benchmark,
      v['rollback-migration'],
      v.migrate,
      v.audit,
      v['set-budget'] !== undefined,
      v.brief,
      v.architecture,
      v.optimize,
      v.recipes,
      v.diagnose,
      v.headless,
      v.replay,
      v.bundle,
      v['restore-bundle'],
      v.health,
      v.forecast,
      v.mcp,
      v.handoff,
      v.report,
      v.reruns,
      v.stats,
      v.template,
      v.init,
      v.check,
      v.rehearse,
      v.next,
      v.reviews,
      v.open,
    ].filter(Boolean).length <= 1,
    'Choose one operation at a time.',
  );
  check(
    v.task === undefined || (v.reviews && /^[\w-]{1,80}$/.test(v.task)),
    'Use --task with --reviews and a valid task ID.',
  );
  check(!v['allow-queue'] || v.mcp, 'Use --allow-queue with --mcp.');
  if (v.delegate !== undefined) {
    check(positionals.length === 1 && Object.keys(v).every(key => key === 'delegate'),
      'Use --delegate alone with one explicit project.');
    const raw = v.delegate === '-' ? readFileSync(0, 'utf8') : v.delegate;
    check(Buffer.byteLength(raw) <= 65536, 'Keep delegated task JSON under 64 KiB.');
    let task;
    try {
      task = JSON.parse(raw);
    } catch {
      throw new Error('Provide one valid JSON task to --delegate.');
    }
    return console.log(JSON.stringify(delegateCLI(roots[0], {env, monthly}, task)));
  }
  check(
    v.approve === undefined ||
      v.run || v.apply || v['series-usd'] !== undefined ||
      v.canary ||
      v.rolling ||
      !!v.headless ||
      v['rollback-migration'] ||
      v.migrate ||
      !!v.audit ||
      !!v['new-file'],
    'Use --approve with an operation that supports a preview.',
  );
  check(v.apply === undefined || /^[\w-]{1,80}$/.test(v.apply), 'Specify a task ID for --apply.');
  check(v['approve-edits'] === undefined || ((v.run || v.rolling) && v.approve && v['approve-edits']),
    'Use --approve-edits with an approved rolling run.');
  const studio = studioDefaults();
  check(!v['use-project-key'] || (positionals.length === 1 && !v.workspace &&
    (v.rolling || v['series-usd'] !== undefined || v['continuous-usd'] !== undefined || v['preview-continuous-usd'] !== undefined)),
    'Use --use-project-key only with one explicit rolling or continuous project or its preview.');
  if (v['use-project-key']) studio['saved-keys'] = true;
  const automation = {studio, credentials:studio['saved-keys'] ? credentialStore() : undefined};
  check(
    [v.billing, v.simulate, v.symbol, v['new-file']].every((x) => x !== ''),
    'Provide the required argument.',
  );
  check(v.pin === undefined || v.history || v.manifest, 'Use --pin with --history or --manifest.');
  if (v.onboard) return console.log(JSON.stringify(roots.map(interview)));
  if (v['stop-all']) {
    const results = roots.map((path, i) => {
      try {
        const root = realpathSync(path);
        return {
          project: i + 1,
          requested: requestStop(privateDir(root, projectConfig(root).stateDir, true)),
        };
      } catch {
        return { project: i + 1, error: 'Could not read active run. Check the console.' };
      }
    });
    if (results.some((r) => r.error)) process.exitCode = 1;
    return console.log(JSON.stringify(results));
  }
  if (v.endurance)
    return endurance()
      .then((x) => console.log(JSON.stringify(x)))
      .catch(fail);
  if (v.billing) {
    const stat = lstatSync(v.billing);
    check(
      roots.length === 1 && stat.isFile() && stat.size <= 262144,
      'Choose one project and a regular billing file under 256 KiB.',
    );
    const s = workspace(roots, { inspect: true, env, monthly });
    try {
      return console.log(
        JSON.stringify(s().command('billing', { records: readFileSync(v.billing, 'utf8') })),
      );
    } finally {
      s.close();
    }
  }
  if (v.scale || v.stress)
    return (v.stress ? stress() : scaleBenchmark())
      .then((x) => console.log(JSON.stringify(x)))
      .catch(fail);
  if (v['series-usd'] !== undefined) {
    check(roots.length === 1 && positionals.length === 1 && !v.workspace,
      'Select one explicit project for a series.');
    return seriesCLI(roots[0], {env,monthly,...automation,checks:v.checks,record:v.record,
      confirmUSD:v['confirm-usd']}, v['series-usd'], v.approve)
      .then(result => console.log(JSON.stringify(result))).catch(fail);
  }
  const continuous = v['continuous-usd'] ?? v['preview-continuous-usd'];
  if (continuous !== undefined) {
    check(roots.length === 1 && positionals.length === 1 && !v.workspace && !v['confirm-usd'],
      'Specify one explicit project and a session spending limit.');
    return continuousCLI(roots[0], {env,monthly,...automation,checks:v.checks,record:v.record},
      continuous, v['preview-continuous-usd'] !== undefined)
      .then(result => console.log(JSON.stringify(result))).catch(fail);
  }
  if (v.apply) {
    check(roots.length === 1, 'Select one project for --apply.');
    return console.log(JSON.stringify(applyCLI(roots[0], {env, monthly, studio, checks:v.checks}, v.apply, v.approve)));
  }
  if (v.rolling || v.canary || v.run) {
    check(roots.length === 1, 'Choose one rolling project. Use a shared file for separate projects.');
    return rollingCLI(
      roots[0],
      {
        env,
        monthly,
        ...automation,
        canary: v.run ? !studio['skip-trial'] : !!v.canary,
        editApproval: v['approve-edits'],
        confirmUSD: v['confirm-usd'],
        checks: v.checks,
        record: v.record,
      },
      v.approve,
    )
      .then((x) => console.log(JSON.stringify(x)))
      .catch(fail);
  }
  if (v['rolling-status'] || v['pause-rolling']) {
    check(!v['pause-rolling'] || roots.length === 1, 'Select a project to pause.');
    const s = workspace(roots, { inspect: true, env, monthly, checks: v.checks });
    try {
      return console.log(
        JSON.stringify(s.managers.map(v['pause-rolling'] ? requestPause : rollingStatus)),
      );
    } finally {
      s.close();
    }
  }
  if (v['new-file']) {
    check(roots.length === 1, 'Choose one project.');
    return console.log(JSON.stringify(prepareSource(roots[0], v['new-file'], v.approve)));
  }
  if (
    v.completion ||
    v.replan ||
    v.summary ||
    v.history ||
    v.manifest ||
    v.readiness ||
    v.presets ||
    v['project-benchmark'] ||
    v.simulate ||
    v.symbol
  ) {
    const session = workspace(roots, { inspect: true, env, monthly, checks: v.checks });
    try {
      return console.log(
        JSON.stringify(
          session.managers.map((m) =>
            v.history || v.manifest
              ? receipts(m, { batch: v.manifest, pin: v.pin })
              : v.completion
                ? m.command('completion')
                : v.replan
                  ? m.command('replan')
                  : v.summary
                    ? m.command('summary')
                    : v.readiness
                      ? readiness(m)
                      : v.symbol
                        ? symbol(m.index(), v.symbol)
                        : v.presets
                          ? presets(m)
                          : v.simulate
                            ? simulateBudget(m, v.simulate.split(',').map(Number))
                            : projectBench(m),
          ),
        ),
      );
    } finally {
      session.close();
    }
  }
  check(v.audit !== '', 'Supply a batch ID.');
  if (v.doctor || v.benchmark || v['rollback-migration'] || v.migrate || v.audit) {
    check(roots.length === 1, 'Select one project.');
    const op = v.doctor
      ? doctor()
      : v.benchmark
        ? benchmark()
        : v.migrate || v['rollback-migration']
          ? migrate(roots[0], v.approve, v['rollback-migration'])
          : audit(roots[0], { env, monthly, confirmUSD: v['confirm-usd'] }, v.audit, v.approve);
    return Promise.resolve(op)
      .then((r) => console.log(JSON.stringify(r)))
      .catch(fail);
  }
  check(v.headless !== '' && v.replay !== '', 'Supply task IDs.');
  check(
    v.department === undefined || v['set-budget'] !== undefined,
    'Use --department with --set-budget.',
  );
  if (v['set-budget'] !== undefined)
    return console.log(
      JSON.stringify(setBudget(env.SWARM_BUDGET_FILE, Number(v['set-budget']), v.department)),
    );
  if (v.recipes) return console.log(JSON.stringify(recipes));
  if (v.architecture || v.optimize) {
    const { managers } = workspace(roots, { env, monthly, inspect: true });
    return console.log(
      JSON.stringify(
        managers.map((m) => ({
          project: m.project.name,
          ...(v.architecture ? architecture(m) : optimize(m)),
        })),
      ),
    );
  }
  if (v.diagnose) {
    const { managers } = workspace(roots, { env, monthly, inspect: true });
    return Promise.all(
      managers.map(async (m) => ({ project: m.project.name, profiles: await diagnose(m) })),
    )
      .then((rows) => {
        console.log(JSON.stringify(rows));
        if (rows.some((x) => x.profiles.some((p) => p.status !== 'Available'))) process.exitCode = 2;
      })
      .catch(fail);
  }
  if (v.brief) {
    const { managers } = workspace(roots, { studio, env, monthly, inspect: true });
    const batches = nextBatches(managers);
    return console.log(JSON.stringify(managers.map((m, i) => briefing(m, batches[i]))));
  }
  if (v.headless || v.replay) {
    check(roots.length === 1, 'Use one project for headless runs and replay.');
    const op = v.headless
      ? headless(
          roots[0],
          { ...automation, env, monthly, confirmUSD: v['confirm-usd'], checks: v.checks, record: v.record },
          v.headless.split(','),
          v.approve,
        )
      : replay(workspace(roots, { env, inspect: true })(), v.replay);
    return op
      .then((result) => {
        console.log(JSON.stringify(result));
        if (result.ok === false) process.exitCode = 2;
      })
      .catch(fail);
  }
  if (v.bundle) {
    const get = workspace(roots, { env, monthly, inspect: true });
    return console.log(
      JSON.stringify(
        exportBundle(get.managers, v.bundle, monthly ?? (roots.length > 1 ? 100 : undefined), env),
      ),
    );
  }
  if (v['restore-bundle']) {
    check(positionals.length && !v.monthly, 'Supply destination folders explicitly.');
    return console.log(
      JSON.stringify(
        restoreBundle(roots, v['restore-bundle'], env, v.workspace ? resolve(v.workspace) : undefined),
      ),
    );
  }
  if (v.mcp) return serve(roots, { env, monthly }, v['allow-queue']).catch(fail);
  if (v.forecast)
    return console.log(
      JSON.stringify(
        workspace(roots, { env, monthly, inspect: true }).managers.map((m) => ({
          name: m.project.name,
          ...forecast(m),
        })),
      ),
    );
  if (v.health || v.report || v.handoff || v.reruns) {
    const { managers } = workspace(roots, { ...(v.health ? automation : {studio}), env, monthly, inspect: true, checks: v.checks });
    const batches = v.handoff ? nextBatches(managers) : [];
    return console.log(
      JSON.stringify(
        managers.map((m, i) =>
          v.report
            ? report(m)
            : v.handoff
              ? { ...batches[i], ...handoff(m) }
              : { name: m.project.name, ...(v.health ? health(m) : { reruns: choices(m) }) },
        ),
      ),
    );
  }
  if (v.template || v.stats) {
    const { managers } = workspace(roots, { env, monthly, inspect: true });
    if (v.template) {
      check(managers.length === 1, 'Export one project at a time.');
      return console.log(JSON.stringify(managers[0].exportTemplate(), null, 2));
    }
    return console.log(
      JSON.stringify(managers.map((m) => ({ name: m.project.name, metrics: m.stats() }))),
    );
  }
  if (v.next || v.reviews) {
    const { managers } = workspace(roots, { studio, env, monthly, inspect: true });
    const result = v.next ? nextBatches(managers) : managers.map((m) => pendingReviews(m, v.task));
    if (v.task)
      check(
        result.some((p) => p.pending.length),
        'No pending proposal for this task.',
      );
    return console.log(JSON.stringify(result));
  }
  if (v.init || v.check || v.rehearse) {
    const result = roots.map((path) => {
      const root = realpathSync(path);
      const file = join(root, 'swarm.config.json');
      if (v.init)
        writeFileSync(
          file,
          JSON.stringify(
            { schemaVersion: 1, sources: [{ dir: 'src' }], tasks: [], reviewers: [] },
            null,
            2,
          ) + '\n',
          { flag: 'wx' },
        );
      const config = withStudioReview(projectConfig(root), studio);
      const { primary, profiles } = providerProfiles(config, env);
      if (v.init && !existsSync(join(root, 'src')))
        return { created: file, next: 'Set sources, then run --check.' };
      const { editable, references } = fileCatalog(root, config.sources, config.rules);
      const index = buildIndex(references);
      const plan = bind(config, profiles, primary);
      plan.workerTools = workerToolPicker(plan,loadChecks(root,v.checks));
      if (config.localFirst) {
        const list = [...profiles.values()];
        const view = {
          project: plan,
          profiles: list,
          keys: new Map(list.map((p) => [p.name, env[p.keyEnv]])),
        };
        plan.recommend = (t) => localPreference(view, t);
      }
      const estimates = config.tasks.map((t) => {
        const { id, amount, reviews, sample, inputBytes, profile, saved, impact, route, tests } =
          estimateJob(t, readScope(editable, t.files), index, plan, !!v.rehearse);
        return {
          id,
          workerTools: plan.workerTools(t),
          inputBytes,
          impact,
          tests,
          route,
          profile,
          saved,
          after: t.after,
          reserveUSD: (amount + integrationCost([t], config.finalProfile)) / 1e6,
          reviewUSD: reviews / 1e6,
          sample,
          overlaps: config.tasks
            .filter(
              (other) =>
                other !== t && other.phase === t.phase && other.files.some((f) => t.files.includes(f)),
            )
            .map((other) => other.id),
        };
      });
      return {
        id: config.id,
        name: config.name,
        estimates,
        worker: primary.name,
        finalReviewer: config.finalReviewer,
        revisions: config.revisions,
        providers: [...profiles.values()].map((p) => ({
          ...p,
          ready: !p.placeholder && (!p.keyEnv || !!env[p.keyEnv]),
        })),
        phases: config.phases.map((p) => p.id),
        reviewers: config.reviewers,
        limits: config.limits,
        tasks: config.tasks.map((t) => t.id),
        editable: [...editable.keys()],
        readOnly: [...references.keys()].filter((f) => !editable.has(f)),
      };
    });
    return console.log(JSON.stringify(result, null, 2));
  }
  const port = Number(v.port ?? 4781);
  check(/^\d{1,5}$/.test(v.port ?? '4781') && port <= 65535, 'Choose a local port from 0 to 65535.');
  let get;
  const { server, token } = consoleServer(
    Object.assign((id) => get(id), { projects: () => get.projects?.(), revision: () => get.revision() }),
  );
  server.on('error', (err) => {
    console.error(
      err.code === 'EADDRINUSE'
        ? 'Port ' + port + ' is in use. Use --port 0 for an available local port.'
        : 'Cannot open studio.',
    );
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    try {
      get = workspace(roots, {
        studio,
        credentials: credentialStore(),
        monthly,
        env,
        git: v.git,
        record: v.record,
        checks: v.checks,
      });
      for (const m of get.managers) m.defaultsStore = studioDefaults;
    } catch (error) {
      server.close();
      return fail(error);
    }
    const url = 'http://127.0.0.1:' + server.address().port + '/#' + token;
    console.log(
      'Swarm Studio · private link\n' + url + '\nCtrl+C to close. No tasks start automatically.',
    );
    if (v.open) {
      const [command, params] =
        process.platform === 'win32'
          ? [
              join(process.env.SystemRoot, 'System32', 'rundll32.exe'),
              ['url.dll,FileProtocolHandler', url],
            ]
          : process.platform === 'darwin'
            ? ['/usr/bin/open', [url]]
            : ['xdg-open', [url]];
      const {
        SystemRoot,
        PATH,
        USERPROFILE,
        HOME,
        DISPLAY,
        WAYLAND_DISPLAY,
        XDG_RUNTIME_DIR,
        DBUS_SESSION_BUS_ADDRESS,
      } = process.env;
      execFile(
        command,
        params,
        {
          windowsHide: true,
          env: {
            SystemRoot,
            PATH,
            USERPROFILE,
            HOME,
            DISPLAY,
            WAYLAND_DISPLAY,
            XDG_RUNTIME_DIR,
            DBUS_SESSION_BUS_ADDRESS,
          },
        },
        (error) => {
          if (error) console.warn('Open the private URL above.');
        },
      );
    }
  });
  const close = () => {
    for (const m of get?.managers || []) if (m.run) m.stop();
    server.close();
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}
export function fail(err) {
  console.error(err instanceof SyntaxError ? 'Invalid configuration JSON.' : err.message);
  process.exitCode = 1;
}
