import { completion } from './completion.mjs';
import { withStudioReview } from './studio-defaults.mjs';
import {
  reviewSlots,
  observeQuality,
  allowance,
  windowEnd,
  approvalInfo,
  confirmCost,
} from './rollout.mjs';
import { monitor } from './emergency.mjs';
import { nextSteps } from './strategy.mjs';
import { allowTools, allowStage } from './permissions.mjs';
import { checkHosts } from './hosts.mjs';
import { combine } from './integration.mjs';
import { manifest, closeManifest, receipts, receipt } from './receipts.mjs';
import { followups, summary, pulse } from './signals.mjs';
import { priority, enforce, excluded } from './intent.mjs';
import { capacity, checkPause, prepareRolling, rollingStatus } from './rolling.mjs';
import { record as journalEntry, compact, replayJournal } from './journal.mjs';
import { withinTeams } from './teams.mjs';
import { inbox, resolveDraft } from './exchange.mjs';
import { gaps, risk, learningReport, simulateBudget } from './readiness.mjs';
import { loadOutlines, saveOutlines } from './navigation.mjs';
import { reviewTeam } from './intent.mjs';
import { inherit } from './families.mjs';
import { connectLimits, taskBook } from './limits.mjs';
import { retention } from './retention.mjs';
import { difficulty, optimize, architecture, recipes } from './advisor.mjs';
import { dispatchBatch, fuse, unmerge, discover } from './coordination.mjs';
import { revalidate, rebase, anchors } from './revalidate.mjs';
import { branch } from './branch.mjs';
import { plugins } from './assurance.mjs';
import { evidence, remember, lessonsFor, recommend, specialist, specialists } from './learning.mjs';
import { comparePreview, compare, winner, seedProposal, selectWinner } from './benchmark.mjs';
import { conflicts } from './insights.mjs';
import { coverage, markEvidence } from './outcomes.mjs';
import { forecast, duplicates, splitTask } from './planning.mjs';
import { acquire, recover, prepare, checkpoint } from './recovery.mjs';
import {
  estimateReceipt,
  health,
  report,
  results,
  choices,
  log,
  reconcile,
  billingPreview,
} from './activity.mjs';
import { bind, blockers, guidance, findings, template, validateGraph } from './workflow.mjs';
import {
  routing,
  canSearch,
  contextPreview,
  redactor,
  scoped,
  impact,
  inputStamp,
  searchable,
  recipients,
} from './scope.mjs';
import { Gates, metrics, progress, allocate, dispatch } from './performance.mjs';
import { checkSnapshot, loadChecks, viewPair } from './verify.mjs';
import { prepareContext, account, month, work, integrate, integrationCost } from './execution.mjs';
import { existsSync, mkdirSync, realpathSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { projectConfig, privateDir, fileCatalog, settings } from './project.mjs';
import { reviewCost } from './review.mjs';
import {
  peakInput,
  fingerprint,
  sensitive,
  atomic,
  check,
  readScope,
  snapshot,
  assemble,
} from './proposals.mjs';
import { providerProfiles, generate } from './providers.mjs';
import { buildIndex, workerEstimate, sample } from './context.mjs';
const done = (t) => ['applied', 'skipped', 'accepted'].includes(t.status);
const editable = (t) => ['failed', 'queued', 'skipped', 'stopped'].includes(t.status);
const overlap = (a, b) => a.files.some((file) => b.files.includes(file));
const clean = (s, len) => typeof s === 'string' && s.trim() && s.length <= len;
const dollars = (value) => Math.round(value * 1e6);
const message = (e) =>
  e.code || sensitive(e.message)
    ? 'Local file or network operation failed. Check the console folder and connection.'
    : e.message;
export function workerToolPicker(project, policy) {
  const tools = policy?.scripts.filter(s=>s.workerTasks) ?? [];
  return task => {
    if (!tools.length) return;
    const worker = project.route?.(task) ?? project.primary;
    if (!canSearch(worker)) return;
    const profiles = recipients(project, worker, task);
    const allowed = tools.filter(s => s.workerTasks.includes(task.id) && allowTools(profiles,s.name));
    return allowed.length ? allowed.map(s=>s.name) : undefined;
  };
}

export function estimateJob(task, sources, index, project, trial, tasks = []) {
  enforce(project, task);
  const reviewers = reviewTeam(project, task);
  const assignment = {
    ...task,
    workerTools: project.workerTools?.(task),
    reviewLead: project.lead?.(task),
    concepts: project.concepts,
    adaptiveContext: project.rollout?.adaptiveContext,
    autoFocus: project.autoFocus,
    profile: project.route?.(task) ?? project.primary,
    guidance: guidance(project, task),
    prior: findings(task, tasks, project),
  };
  if (!trial) {
    for (const profile of [assignment.profile, ...(assignment.profile.chain || [])]) {
      allowStage(profile, 'edits');
      if (task.refine) allowStage(profile, 'refine');
    }
    for (const r of [...reviewers, project.escalator].filter(Boolean))
      for (const p of [r.profile, ...(r.profile.chain || [])]) allowStage(p, 'review');
    if (project.finalProfile)
      for (const p of [project.finalProfile, ...(project.finalProfile.chain || [])])
        allowStage(p, 'integration');
  }
  if (project.extensions?.hosts) {
    for (const p of [
      assignment.profile,
      ...reviewers.map((r) => r.profile),
      project.escalator?.profile,
    ].filter(Boolean))
      checkHosts(project, p, task.area);
    if (project.finalProfile) checkHosts(project, project.finalProfile, 'Batch review');
  }
  const affected = impact(index, task.files);
  index = scoped(project, assignment, index);
  const reviews = reviewCost(assignment, sources, [
    ...reviewers,
    ...(project.escalator ? [project.escalator] : []),
  ]);
  const worker = workerEstimate(assignment, sources, index);
  const attempts = project.revisions || 0;
  const revise = attempts
    ? worker.amount +
      Math.ceil(
        49152 * Math.max(...[assignment.profile, ...(assignment.profile.chain || [])].map(peakInput)),
      ) +
      reviews
    : 0;
  return {
    id: task.id,
    reviewerIds: reviewers.map((r) => r.id),
    reviewLead: assignment.reviewLead,
    impact: affected,
    tests: discover(index, task.files, affected),
    guidanceHash: fingerprint(assignment.guidance),
    contextGroup: task.contextGroup,
    lessons: lessonsFor(project, task),
    specialist: task.specialist,
    refine: task.refine,
    testFiles: task.testFiles,
    route: routing(project, task),
    feedback: task.feedback,
    reviews: reviews * (1 + attempts),
    saved: worker.saved,
    profile: assignment.profile.name,
    revisionUSD: (revise * attempts) / 1e6,
    seed: task.seed,
    amount: (task.seed ? 0 : worker.amount) + reviews + attempts * revise,
    inputBytes: worker.inputBytes,
    prior: assignment.prior,
    hashes: snapshot(sources),
    sample: trial ? sample(task, sources, index) : [],
  };
}
export class Manager {
  constructor(
    root,
    {
      sharedOutlines,
      extensions,
      record = false,
      git = false,
      dir,
      key,
      credentials,
      studio,
      worker = generate,
      catalog,
      config,
      checks,
      gates = new Gates(),
      inspect = false,
      queueOnly = false,
      env = process.env,
    } = {},
  ) {
    root = realpathSync(root);
    this.root = root;
    this.gates = gates;
    this.record = record;
    this.git = git;
    this.plugins = plugins(extensions);
    this.checks = loadChecks(root, checks);
    this.checkCount = (this.checks?.scripts.length || 0) + (this.plugins.manifest?.checks.length || 0);
    this.sharedOutlines = sharedOutlines;
    this.cache = new Map();
    this.lookups = new Map();
    this.mask = redactor(env, () => this.keys.values());
    this.studio = studio;
    this.project = withStudioReview(projectConfig(root, config), studio);
    if (this.project.isolateWorkers) {
      this.checks ??= { timeout: 60000, scripts: [], inputs: [] };
      this.checkCount++;
    }
    this.project.workerTools = workerToolPicker(this.project,this.checks);
    this.project.tools = (t) =>
      this.plugins.context(t, (name) =>
        allowTools(recipients(this.project, this.project.route(t), t), name),
      );
    this.project.extensions = this.plugins.manifest;
    this.project.notes = () => this.notes();
    this.project.findTask = (id) =>
      this.rolling?.byId.get(id) ?? this.state.tasks.find((p) => p.id === id);
    this.project.lead = (t) => {
      const lead = this.project.teamChoice?.(this.project.teamLeads, t.area);
      if (lead) return lead;
      if (!this.project.specializeReviews) return;
      const match = learningReport(this)
        .reviewers.filter(
          (g) =>
            g.area === t.area &&
            g.useful / g.rated >= 0.75 &&
            this.project.reviewers.some((n) => n.id === g.id && n.profile.model === g.model),
        )
        .sort((a, b) => b.useful / b.rated - a.useful / a.rated || b.rated - a.rated);
      return match[0]?.id;
    };
    const { sources, reviewers, stateDir } = this.project;
    const files = catalog
      ? { editable: catalog, references: catalog }
      : fileCatalog(root, sources, this.project.rules);
    if (catalog && this.project.rules.length) {
      const allowed = new Map(
        [...catalog].filter(([alias, path]) => !excluded(this.project, alias, path.slice(root.length))),
      );
      files.editable = files.references = allowed;
    }
    this.catalog = files.editable;
    this.references = files.references;
    const { primary, profiles } = providerProfiles(this.project, env);
    if (env.SWARM_ALLOWED_ORIGINS !== undefined || env.SWARM_WORKER_IMAGE !== undefined)
      check(
        !extensions && worker === generate,
        'Operator network policies require built-in workers without extensions.',
      );
    if (extensions?.hosts) {
      this.plugins.manifest.hosts = structuredClone(extensions.hosts);
      for (const p of profiles.values()) if (this.plugins.provider(p)) p.keyEnv = null;
    }
    for (const p of profiles.values())
      if (p.permissions?.network === 'loopback')
        check(
          !this.plugins.provider(p) && !p.chain?.some((q) => q.permissions?.network !== 'loopback'),
          'Loopback profiles exclude provider extensions and remote fallbacks.',
        );
    this.primary = primary;
    this.offline = !!(this.project.offline || env.SWARM_OFFLINE === '1');
    if (this.offline)
      check(!extensions && !checks, 'Offline mode excludes external checks and host extensions.');
    bind(this.project, profiles, primary);
    this.profiles = [primary, ...[...profiles.values()].filter((p) => p !== primary)];
    this.keys = new Map(this.profiles.map((p) => [p.name, p.keyEnv ? env[p.keyEnv] || '' : '']));
    const keyReader = !this.offline && (!inspect || studio?.['saved-keys']) ? credentials : undefined;
    this.credentials = inspect ? undefined : keyReader;
    this.keySources = new Map();
    this.environmentKeys = new Map(this.keys);
    this.savedKeys = new Set();
    for (const p of this.profiles) {
      if (!p.keyEnv) continue;
      if (this.keys.get(p.name)) this.keySources.set(p.name, 'environment');
      if (keyReader) {
        try {
          const stored = keyReader.read(root, p);
          if (stored) {
            this.keys.set(p.name, stored);
            this.keySources.set(p.name, 'saved');
            this.savedKeys.add(p.name);
          }
        } catch {
          this.keys.set(p.name, '');
          this.keySources.set(p.name, 'unreadable');
          this.savedKeys.add(p.name);
        }
      }
    }
    if (key !== undefined) {
      this.keys.set(primary.name, key);
      this.keySources.set(primary.name, key ? 'session' : 'missing');
    }
    this.inspect = inspect;
    dir ??= privateDir(root, stateDir, inspect);
    this.worker = worker;

    this.dir = dir;
    this.controllers = new Map();
    this.run = null;
    if (!inspect) mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!inspect) this.lock = acquire(dir);
    try {
      if (queueOnly)
        check(!existsSync(join(dir, 'pending-write.json')), 'Open the console for edit recovery first.');
      this.path = join(dir, 'queue.json');
      if (existsSync(this.path))
        check(
          lstatSync(this.path).isFile() && lstatSync(this.path).nlink === 1,
          'Linked queues are excluded.',
        );
      this.state = existsSync(this.path)
        ? JSON.parse(readFileSync(this.path, 'utf8'))
        : {
            tasks: structuredClone(this.project.tasks),
            ledger: [],
            revision: 0,
            activity: [],
            settings: this.project.limits,
          };
      replayJournal(this);
      settings(this.state.settings);
      const interrupted =
        this.state.schedule?.stage === 'running' || this.state.schedule?.stage === 'pausing';
      if (interrupted && !inspect) this.state.schedule.stage = 'interrupted';
      connectLimits([this]);
      if (this.project.splitBytes) {
        const ids = new Set(this.project.tasks.map((t) => t.id));
        const parents = new Set(
          [...ids].filter((id) => /-[a-f0-9]{10}$/.test(id)).map((id) => id.slice(0, -11)),
        );
        check(
          !this.state.tasks.some(
            (t) =>
              !ids.has(t.id) &&
              (parents.has(t.id) || (/-[a-f0-9]{10}$/.test(t.id) && ids.has(t.id.slice(0, -11)))),
          ),
          'Task splitting would duplicate saved work. Keep the original IDs or create a separate project.',
        );
      }
      const starters = new Map(this.project.tasks.map((t) => [t.id, t]));
      const attempts = new Map(this.state.ledger.map((r) => [r.id, r.task]));
      const existing = new Map(this.state.tasks.map((t) => [t.id, t]));
      for (const task of this.state.tasks) {
        const parent = existing.get(task.splitFrom || attempts.get(task.followup));
        task.family ??= starters.get(task.id)?.family ?? (parent ? inherit(parent) : undefined);
      }
      const recovery = { at: Date.now(), requeued: 0, stopped: 0, held: 0 };
      const unresolved = new Map(this.state.ledger.filter((e) => e.held).map((e) => [e.id, e]));
      const known = new Set(this.state.tasks.map((t) => t.id));
      for (const group of this.state.fusions || []) for (const part of group) known.add(part.id);
      for (const t of this.project.tasks)
        if (!known.has(t.id)) this.state.tasks.push(structuredClone(t));
      for (const task of this.state.tasks) {
        check(
          typeof task.id === 'string' &&
            /^[\w-]{1,80}$/.test(task.id) &&
            this.project.phases.some((p) => p.id === task.phase),
          'Saved task ID or phase is invalid. Keep existing phase IDs.',
        );

        if (!inspect && ['running', 'waiting', 'checking'].includes(task.status)) {
          const row = unresolved.get(task.attempt);
          if (task.status === 'waiting' && !row) {
            recovery.requeued++;
            task.status = 'queued';
            continue;
          }
          task.status = 'stopped';
          recovery.stopped++;
          if (row) {
            task.held = true;
            row.outcome = 'stopped';
            recovery.held++;
          }
          task.note = row
            ? 'Interrupted by restart. Check the budget before retrying.'
            : 'Interrupted by restart. Review the task before retrying.';
        }
      }
      validateGraph(this.state.tasks, this.project.phases);
      if (this.project.economy?.length) this.index();
      this.project.recommend = (t) =>
        this.run?.routing?.has(t.id) ? this.run.routing.get(t.id) : recommend(this, t);
      for (const t of this.state.tasks) {
        this.project.route(t);
        specialist(this.project, t);
      }
      if (!inspect) {
        recover(this);
        if (recovery.stopped || recovery.requeued) {
          this.state.lastRecovery = recovery;
          this.save(
            'Recovered after interruption · ' +
              recovery.requeued +
              ' returned to queue · ' +
              recovery.stopped +
              ' stopped · ' +
              recovery.held +
              ' unresolved charges',
          );
        } else this.save();
      }
    } catch (e) {
      this.lock?.release();
      throw e;
    }
  }
  close() {
    check(!this.rechecking && !this.run, 'Stop the run first.');
    this.lock?.release();
    this.lock = null;
  }
  writable() {
    check(!this.inspect && this.lock, 'This is a read-only queue snapshot.');
    this.lock.assert();
  }
  save(event, entry) {
    this.writable();
    if (event) this.state.activity.unshift({ at: Date.now(), event });
    this.state.activity = this.state.activity.slice(0, 60);
    this.state.revision++;
    if (this.rolling && entry) {
      if (entry.files) this.run.changes.set(entry.task, this.state.revision);
      return journalEntry(this, entry);
    }
    if (this.run?.rolling) this.run.baseline = this.state.revision;
    atomic(this.path, JSON.stringify(this.state, null, 2));
    compact(this);
  }
  budget() {
    const entries = this.state.ledger.filter((row) => row.month === month());
    const total = (held) =>
      entries.filter((row) => row.held === held).reduce((n, row) => n + row.amount, 0);
    const used = total(false),
      held = total(true);
    return {
      month: month(),
      used,
      held,
      left: Math.max(0, dollars(this.state.settings.monthly) - used - held),
    };
  }
  phaseList() {
    let blockedBy = null;
    return this.project.phases.map(({ id, label, brief }) => {
      const phase = { id, label, brief, blockedBy };
      if (!blockedBy && this.state.tasks.some((t) => t.phase === id && !done(t))) blockedBy = label;
      return phase;
    });
  }
  notes() {
    return (this.state?.lessons || []).map((n) => {
      if (!n.files?.length) return n;
      try {
        if (n.stamp === fingerprint(JSON.stringify(snapshot(this.scope(n))))) return n;
      } catch {}
      return { ...n, active: false, expired: true };
    });
  }
  index() {
    const path = join(this.dir, 'symbols-v1.json');
    const index = buildIndex(
      this.references,
      this.cache,
      this.cache.size ? undefined : loadOutlines(path),
      this.sharedOutlines,
    );
    if (this.project.economy?.length) this.strategySnapshot = index;
    index.similarity = this.plugins.similarity;
    // Fail before a planning call could disclose even a fragment of a connected provider key.
    for (const key of new Set(this.keys.values()))
      if (key?.length >= 12) {
        for (const [file, source] of index.sources)
          check(
            !source.includes(key) && !file.includes(key),
            'Remove provider credentials from indexed sources.',
          );
      }
    if (!this.inspect && this.savedIndex !== index.hash) {
      if (index.cache.indexed !== index.cache.restored || this.savedIndex) saveOutlines(path, index);
      this.savedIndex = index.hash;
    }
    return index;
  }
  assignedProfiles(tasks = this.state.tasks) {
    const ps = new Set(
      [
        ...tasks.map((t) => this.project.route(t)),
        ...tasks.flatMap((t) => reviewTeam(this.project, t).map((r) => r.profile)),
        this.project.finalProfile,
        this.project.escalator?.profile,
      ]
        .filter(Boolean)
        .flatMap((p) => [p, ...(p.chain || [])]),
    );
    if (!ps.size) ps.add(this.primary);
    return [...ps];
  }
  missingModels(tasks) {
    return this.assignedProfiles(tasks)
      .filter((p) => p.placeholder)
      .map((p) => p.name);
  }
  missingKeys(tasks) {
    const ps = this.assignedProfiles(tasks);
    return [...new Set([...ps].filter((p) => p.keyEnv && !this.keys.get(p.name)).map((p) => p.keyEnv))];
  }
  ready(tasks) {
    return !this.missingModels(tasks).length && !this.missingKeys(tasks).length;
  }
  assignment(task) {
    return {
      ...task,
      workerTools: this.project.workerTools(task),
      reviewLead: this.project.lead?.(task),
      concepts: this.project.concepts,
      adaptiveContext: this.project.rollout?.adaptiveContext,
      autoFocus: this.project.autoFocus,
      profile: this.project.route(task),
      guidance: guidance(this.project, task),
      prior: findings(task, this.state.tasks, this.project),
    };
  }
  stats() {
    return metrics(this.state.ledger);
  }
  exportTemplate() {
    return template({ ...this.project, limits: this.state.settings }, this.state.tasks);
  }
  view(since) {
    const { tasks, activity, settings, revision } = this.state;
    const resolved = new Set(tasks.filter(done).map((t) => t.id));
    const run = this.run;
    const { name, id, reviewers } = this.project;
    const delta =
      run?.rolling &&
      since?.batch === run.batch &&
      Number.isSafeInteger(since.revision) &&
      since.revision >= run.baseline &&
      since.revision <= revision;
    const visible = delta ? tasks.filter((t) => run.changes.get(t.id) > since.revision) : tasks;
    return {
      projectId: id,
      rollout: this.project.rollout,
      checkImage: this.checks?.image,
      tree: since?.tree ? pulse(this) : undefined,
      policies: this.project.policies,
      offline: this.offline,
      name,
      model: this.primary.model,
      connected: this.ready(),
      missingModels: this.missingModels(),
      hasKey: !!this.keys.get(this.primary.name),
      keyStorage: this.credentials?.label,
      studio: this.studio,
      defaults: this.defaultsStore?.(),
      keyStatus: this.profiles
        .filter((p) => p.keyEnv)
        .map((p) => ({
          name: p.name,
          source: this.keySources.get(p.name) || 'missing',
          saved: this.savedKeys.has(p.name),
        })),
      keyEnv: this.primary.keyEnv,
      cooldowns: this.profiles.filter((p) => this.gates.cooldown(p)).map((p) => p.name),
      profiles: this.profiles,
      reviewers,
      phases: this.phaseList(),
      missingKeys: this.missingKeys(),
      delta: delta || undefined,
      tasks: visible.map((t) => ({
        ...t,
        fused: this.state.fusions?.some((parts) => parts[0].id === t.id),
        blockedBy: (t.after || []).filter((id) => !resolved.has(id)),
        route: this.project.route(t).name,
      })),
      verification: this.checks?.scripts.map(
        (s) => s.name + (s.regression ? ' · regression proof' : ''),
      ),
      gates: this.checks?.scripts
        .map(({ name, gates, unchanged }) => ({ name, gates, unchanged }))
        .filter((r) => r.gates || r.unchanged),
      finalReviewer: this.project.finalReviewer,
      escalation: this.project.escalation,
      revisions: this.project.revisions,
      memory: this.project.memory,
      adaptiveConcurrency: this.project.adaptiveConcurrency,
      autoSplit: this.project.autoSplit,
      record: this.record,
      git: this.git,
      specialists: specialists(this.project),
      extensions: this.plugins.manifest,
      adaptive: this.project.adaptive,
      schedule: this.state.schedule ? rollingStatus(this) : undefined,
      resume: delta ? undefined : this.state.resume,
      settings,
      revision,
      activity,
      budget: this.budget(),
      overall: this.overall?.(),
      ceiling: this.ceiling?.(),
      poolMonthly: this.pool?.limit(),
      sharedLeft: this.sharedLeft?.(),
      files: delta ? undefined : [...this.catalog.keys()].sort(),
      run: run && {
        batch: run.rolling ? run.batch : undefined,
        rolling: run.rolling,
        pausing: !!this.rolling?.pause,
        grouped: !!this.rolling?.grouped,
        limit: run.limit,
        ...progress(run, this.state),
        trial: run.trial,
        stopping: run.stopping,
        ids: delta ? undefined : run.ids,
        started: run.started,
      },
    };
  }
  task(id) {
    const task = this.rolling?.byId.get(id) ?? this.state.tasks.find((t) => t.id === id);
    check(task, 'Unknown task.');
    return task;
  }
  scope(task) {
    return readScope(this.catalog, task.files);
  }
  artifact(id, kind = 'proposal') {
    check(/^[a-f0-9-]{36}$/i.test(id), 'Invalid attempt ID.');
    return join(this.dir, id + '-' + kind + (['before', 'after'].includes(kind) ? '.png' : '.json'));
  }
  readArtifact(id, kind) {
    const file = this.artifact(id, kind);
    check(lstatSync(file).isFile() && lstatSync(file).nlink === 1, 'Linked artifacts are excluded.');
    return JSON.parse(readFileSync(file, 'utf8'));
  }
  // Greedy queue order. Never retry failed or stopped work automatically.
  suggest(available = this.sharedLeft?.() ?? Infinity) {
    const { tasks, settings } = this.state;
    const phase = this.project.phases.find((p) => tasks.some((t) => t.phase === p.id && !done(t)))?.id;
    const jobs = [],
      blocked = [];
    const locked = tasks.filter((t) => ['review', 'changes'].includes(t.status));
    const cap = Math.min(dollars(settings.cap), allowance(this).available, available);
    const book = taskBook(this),
      slots = reviewSlots(this);
    const result = { phase, jobs, blocked, amount: 0 };
    if (this.run || tasks.some((t) => ['running', 'waiting'].includes(t.status)))
      return { ...result, busy: true };
    let index;
    for (const task of this.project.rules.length
      ? [...tasks].sort((a, b) => priority(this.project, b) - priority(this.project, a))
      : tasks) {
      if (task.phase !== phase || task.status !== 'queued') continue;
      if (jobs.length >= Math.min(settings.parallel, 32, slots)) break;
      const conflict = locked.find((t) => overlap(t, task));
      if (conflict) {
        blocked.push({ id: task.id, reason: 'shared file', with: conflict.id });
        continue;
      }
      try {
        const waiting = blockers(task, tasks);
        if (waiting.length) {
          blocked.push({ id: task.id, reason: 'prerequisites', with: waiting });
          continue;
        }
        index ??= this.index();
        const { amount, reviews, profile } = estimateJob(
          task,
          this.scope(task),
          index,
          this.project,
          false,
          tasks,
        );
        const final = integrationCost(
          [...jobs.map((j) => this.task(j.id)), task],
          this.project.finalProfile,
        );
        const extra = final - (result.final || 0);
        if (
          book.blocked(
            [...jobs.map((j) => this.task(j.id)), task],
            [...jobs.map((j) => Math.round(j.reserveUSD * 1e6)), amount],
            final,
          ).length ||
          !withinTeams(
            this,
            [...jobs.map((j) => this.task(j.id)), task],
            [...jobs.map((j) => Math.round(j.reserveUSD * 1e6)), amount],
            final,
          ) ||
          amount + extra > cap - result.amount
        ) {
          blocked.push({ id: task.id, reason: 'budget', reserveUSD: amount / 1e6 });
          continue;
        }
        result.amount += amount + extra;
        result.final = final;
        jobs.push({
          id: task.id,
          profile,
          title: task.title,
          files: task.files,
          reserveUSD: amount / 1e6,
          reviewUSD: reviews / 1e6,
        });
        locked.push(task);
      } catch {
        blocked.push({ id: task.id, reason: 'check source scope or request size' });
      }
    }
    return result;
  }
  prepareJob(task, index, trial) {
    const sources = this.scope(task);
    this.mask({
      input: JSON.stringify({ sources: [...sources], task: this.assignment(task) }),
      instructions: this.project.instructions,
    });
    if (task.seed) seedProposal(this, task, index);
    const job = estimateJob(task, sources, index, this.project, trial, this.state.tasks);
    job.gaps = gaps(task);
    job.routeReason = this.project.recommend?.(task)?.reason;
    job.difficulty = difficulty(task, job.impact, job, this.profiles);
    job.hard = !!(this.project.escalateHard && job.difficulty.score >= 4);
    return job;
  }
  plan(ids, trial, index = this.index(), revision = this.state.revision) {
    check(!this.rechecking && !this.run, 'Stop the current run first.');
    check(Array.isArray(ids) && ids.length && new Set(ids).size === ids.length, 'Select tasks to run.');
    const selected = ids.map((id) => this.task(id));
    check(
      selected.every((t) => t.phase === selected[0].phase),
      'Run one phase at a time.',
    );
    const { blockedBy } = this.phaseList().find((p) => p.id === selected[0].phase);
    check(!blockedBy, 'Finish or skip all ' + blockedBy?.toLowerCase() + ' tasks first.');
    const locked = this.state.tasks.filter((t) => ['review', 'changes'].includes(t.status));
    const jobs = [];
    for (const task of selected) {
      check(!blockers(task, this.state.tasks).length, 'Resolve prerequisites first.');
      check(editable(task) && task.status !== 'skipped', 'Review or requeue the selected task first.');
      const other = locked.find((t) => overlap(t, task));
      check(!other, 'Shared file with “' + other?.title + '”. Review it first or run these separately.');
      locked.push(task);
      const job = this.prepareJob(task, index, trial);
      jobs.push(job);
    }
    const final = integrationCost(selected, this.project.finalProfile);
    const checkHash = checkSnapshot(this.root, this.checks)?.hash;
    const amount = jobs.reduce((n, t) => n + t.amount, final);
    check(Number.isSafeInteger(amount), 'Run reservation is too large.');
    const poolMonthly = this.pool?.limit();
    const spendable = allowance(
      this,
      selected.every((t) => t.feedback && t.attempt) ? 'repair' : 'work',
    ).available;
    const token = snapshot(
      new Map([
        [
          'run',
          JSON.stringify([
            revision,
            windowEnd(this),
            this.root,
            this.pool?.id,
            poolMonthly,
            this.record,
            this.state.settings,
            selected,
            trial,
            index.hash,
            checkHash,
            this.profiles,
            jobs,
            month(),
            this.project,
            this.primary,
          ]),
        ],
      ]),
    ).run;
    const allocation = allocate(
      jobs,
      this.profiles,
      this.state.settings.parallel,
      amount,
      Math.min(dollars(this.state.settings.cap), spendable, this.sharedLeft?.() ?? Infinity),
    );
    const overCap = taskBook(this).blocked(
      selected,
      jobs.map((j) => j.amount),
      final,
    );
    const teamBlocked = !withinTeams(
      this,
      selected,
      jobs.map((j) => j.amount),
      final,
    );
    const backlogBlocked = jobs.length > reviewSlots(this);
    const enough =
      !backlogBlocked &&
      !teamBlocked &&
      !overCap.length &&
      amount <= Math.min(dollars(this.state.settings.cap), spendable, this.sharedLeft?.() ?? Infinity);
    return {
      jobs,
      poolMonthly,
      hosts: this.plugins.manifest?.hosts,
      conflicts: conflicts(index, selected),
      duplicates: duplicates(this.state.tasks).filter((pair) => pair.some((id) => ids.includes(id))),
      allocation,
      ...approvalInfo(this, amount),
      token,
      amount,
      enough,
      backlogBlocked,
      teamBlocked,
      overCap,
      final,
      checkHash,
      cache: index.cache,
      missingKeys: this.missingKeys(selected),
      missingModels: this.missingModels(selected),
      searchable: searchable(this.project, selected, index),
    };
  }
  start({ ids, trial, token, confirmUSD }) {
    this.writable();
    check(typeof trial === 'boolean', 'Choose a rehearsal or API run.');
    const index = this.index();
    const plan = this.plan(ids, trial, index);
    check(plan.token === token, 'Plan changed. Preview it again.');
    check(
      trial || (!plan.missingModels.length && !plan.missingKeys.length && plan.enough),
      'Configure the model and key and stay within the run and monthly limits.',
    );
    if (!trial) confirmCost(this, plan.amount, confirmUSD);
    this.finished = this.#launch(ids, trial, index, plan);
  }
  startRolling(token, canary = false, confirmUSD, editApproval, ceiling = Infinity) {
    this.writable();
    const index = this.index(),
      plan = prepareRolling(this, index, this.state.revision, canary, ceiling);
    const { preview, groups } = plan;
    check(
      preview.count && preview.token === token,
      'The rolling plan changed or has no ready work. Preview again.',
    );
    check(editApproval === undefined || (preview.editApproval && editApproval === preview.editApproval),
      'Preview and authorize clean edits for this exact queue.');
    confirmCost(this, plan.amount, confirmUSD);
    const ids = preview.assignments.map((t) => t.id);
    const byId = new Map(this.state.tasks.map((t) => [t.id, t]));
    const routing = new Map(ids.map((id) => [id, recommend(this, byId.get(id))]));
    this.reserveShared(plan);
    this.rolling = {
      future: plan.amount,
      byId,
      routing,
      grouped: !!(this.checkCount || this.project.finalProfile || this.project.sharedSymbols?.length),
    };
    this.state.schedule = {
      id: randomUUID(),
      stage: 'running',
      canary,
      ids,
      phase: preview.phase,
      started: Date.now(),
      reserved: plan.amount,
    };
    const done = monitor(this, this.state.schedule.id, () => {
      this.rolling.pause = true;
      if (this.run) this.stop();
    });
    const current = month();
    this.finished = (async () => {
      let complete = false;
      try {
        for (const group of groups) {
          if (this.rolling.pause || current !== month()) break;
          // Only continuous sessions supply a finite ceiling. Recheck the
          // approved snapshot before committing any subsequent group.
          if (Number.isFinite(ceiling) && group !== groups[0] &&
              checkSnapshot(this.root, this.checks)?.hash !== group.checkHash) {
            this.rolling.pause = true;
            break;
          }
          this.rolling.future -= group.amount;
          await this.#launch(
            group.jobs.map((j) => j.id),
            false,
            index,
            group,
          );
          if (Number.isFinite(ceiling) &&
              (this.budget().held || group.tasks.some(task => task.status !== 'review'))) {
            this.rolling.pause = true;
            break;
          }
        }
        complete = !this.rolling.pause && current === month();
      } finally {
        done();
        this.state.resume = ids.filter((id) => ['queued', 'stopped'].includes(byId.get(id).status));
        if (canary)
          this.state.lastCanary = {
            ids,
            started: this.state.schedule.started,
            at: Date.now(),
            reserved: plan.amount,
            batches: [
              ...new Set(
                ids
                  .map(
                    (id) =>
                      this.state.ledger.findLast(
                        (e) => e.task === id && e.started >= this.state.schedule.started,
                      )?.batch,
                  )
                  .filter(Boolean),
              ),
            ],
          };
        this.state.schedule.stage = complete ? 'finished' : 'paused';
        this.rolling = null;
        this.save(
          complete
            ? 'Rolling queue finished'
            : 'Rolling queue paused. Preview remaining tasks to continue.',
        );
        this.pool?.sync();
      }
      if (complete && editApproval && !this.budget().held) {
        try {
          const members = ids.map((id) => this.task(id));
          // Fail closed for the entire queue before writing any group. Revalidate
          // each group again at write time using the normal receipt/undo path.
          for (const t of members) {
            check(t.status === 'review', 'Queue needs manual review.');
            const r = this.review(t.id);
            check(r.reports.length && r.reports.every((x) => x.decision === 'approve' && x.confidence !== 'low') &&
              !r.advisories.length && !r.checks.some((s) => /^Ask:/i.test(s)) &&
              r.verification.every((c) => c.pass && !c.deferred && !c.flaky) &&
              this.group(t).every((member) => byId.get(member.id) === member && ids.includes(member.id)),
              'Proposal needs manual review.');
            this.apply(t, [t], true);
          }
          for (const t of members) if (t.status === 'review') this.command('apply', { id: t.id });
        } catch {
          this.save('Automatic approval stopped. Inspect outstanding changes before applying.');
        }
      }
    })();
  }
  pauseRolling() {
    check(this.rolling && this.run, 'No active rolling queue.');
    this.rolling.pause = true;
    this.run.draining = !this.rolling.grouped;
    this.state.schedule.stage = 'pausing';
    this.save('Pausing after current assignments');
  }
  #launch(ids, trial, index, plan) {
    const run = {
      changes: new Map(),
      rolling: !!this.rolling,
      resources: this.rolling ? capacity : undefined,
      checkPause: this.rolling ? () => checkPause(this) : undefined,
      routing: this.rolling?.routing ?? new Map(ids.map((id) => [id, recommend(this, this.task(id))])),
      month: month(),
      index,
      trial,
      ids,
      started: Date.now(),
      workers: plan.allocation.workers,
      failures: new Map(),
      searches: new Map(),
      jobs: dispatch(plan.jobs, this.profiles),
      checkHash: plan.checkHash,
      stage: 'Workers',
      batch: randomUUID(),
      stopping: false,
      previous: new Map(),
    };
    if (!trial) manifest(this, run, plan, index);
    if (!trial && !this.rolling) this.reserveShared(plan);
    if (!trial && this.project.finalProfile)
      run.bill = account(
        this,
        run,
        { id: run.batch, area: 'Batch review' },
        { amount: plan.final },
        this.project.finalProfile,
      );
    if (run.bill) {
      run.bill.entry.participants = ids;
      run.bill.entry.teams = ids.map((id) => this.task(id).area);
    }
    const done = this.rolling ? null : monitor(this, run.batch, () => this.stop());
    this.run = run;
    if (!trial) this.state.resume = ids;
    for (const id of ids) {
      const task = this.task(id);
      run.previous.set(id, { ...task });
      task.status = 'waiting';
    }
    this.save((trial ? 'Rehearsal' : 'API run') + ' started · ' + ids.length + ' tasks');
    return dispatchBatch(this, run, (job) => {
      const task = this.task(job.id),
        sources = this.scope(task);
      check(JSON.stringify(snapshot(sources)) === JSON.stringify(job.hashes), 'Source changed.');
      return prepareContext(this, task, sources, run);
    })
      .then(() => this.finishBatch(run))
      .then(() => run.checkPause?.())
      .finally(() => {
        done?.();
        for (const [id, prior] of run.previous) {
          const t = this.task(id);
          if (run.trial || t.status === 'waiting') {
            if (run.rolling) Object.assign(t, prior);
            else this.state.tasks[this.state.tasks.indexOf(t)] = prior;
          }
        }
        if (!trial)
          this.state.resume = run.ids.filter((id) =>
            ['stopped', 'queued', 'waiting'].includes(this.task(id).status),
          );
        if (this.rolling && run.stopping) this.rolling.pause = true;
        this.run = null;
        if (!this.rolling && !trial && !run.stopping && ids.length === 1 && this.project.autoSplit) {
          const t = this.task(ids[0]);
          if (
            t.files.length > 1 &&
            !this.state.fusions?.some((f) => f[0].id === t.id) &&
            !t.held &&
            ((t.status === 'failed' &&
              /scope|size|incomplete|smaller|shorten|too large|reduce/i.test(t.note)) ||
              (t.status === 'changes' && t.note.startsWith('No progress')))
          ) {
            try {
              splitTask(this, t, true, splitTask(this, t).token);
            } catch {
              this.state.activity.unshift({
                at: Date.now(),
                event: 'Automatic split unavailable for ' + t.id,
              });
            }
          }
        }
        this.save(
          (run.trial ? 'Rehearsal' : 'Run') +
            (run.stopping ? ' stopped' : ' finished') +
            (trial ? ' · no API calls or edits' : ''),
        );
        if (!trial && !this.rolling) this.pool?.sync();
        if (!trial) closeManifest(this, run);
      });
  }
  reserveShared(plan) {
    check(!this.project.department || this.pool, 'Use the shared department budget.');
    check(
      !this.state.poolId || this.pool?.id === this.state.poolId,
      'Open this project with its shared budget.',
    );
    this.pool?.sync(plan.amount, plan.poolMonthly);
  }
  stop() {
    check(this.run, 'No active run.');
    this.run.stopping = true;
    for (const controller of this.controllers.values()) controller.abort();
    this.save('Stop requested. In-flight charges may still apply.');
  }
  async finishBatch(run) {
    if (run.trial || (!this.checkCount && !run.bill && !this.project.sharedSymbols?.length)) return;
    const tasks = run.ids.map((id) => this.task(id));
    let reviewed = run.ids;
    if (!run.stopping && this.project.recoverIndependent && tasks.some((t) => t.status !== 'checking')) {
      const eligible = tasks.filter((t) => t.status === 'checking');
      const failed = tasks.filter((t) => t.status !== 'checking');
      const isolated = eligible.every((t) =>
        failed.every(
          (f) =>
            ![...t.files, ...(t.references || [])].some((x) => f.files.includes(x)) &&
            !impact(run.index, t.files).callers.some((x) => f.files.includes(x)) &&
            !impact(run.index, f.files).callers.some((x) => t.files.includes(x)) &&
            impact(run.index, t.files).count <= 24 &&
            impact(run.index, f.files).count <= 24,
        ),
      );
      if (
        eligible.length &&
        isolated &&
        (eligible.length > 1 || !this.readArtifact(eligible[0].attempt).checks?.some((c) => c.deferred))
      )
        reviewed = eligible.map((t) => t.id);
    }
    const controller = new AbortController();
    this.controllers.set(run.batch, controller);
    let report = { passed: false, checks: [], reason: 'Review the incomplete batch and requeue.' };
    try {
      if (!run.stopping && reviewed.every((id) => this.task(id).status === 'checking')) {
        run.stage = 'Combined checks';
        this.save();
        report = await integrate(this, { ...run, ids: reviewed }, controller);
        controller.signal.throwIfAborted();
      }
    } catch (e) {
      report = { passed: false, checks: [], reason: message(e) };
    } finally {
      this.controllers.delete(run.batch);
      run.bill?.settle(report.passed ? 'accepted' : 'changes');
      for (const task of tasks.filter((t) => t.status === 'checking')) {
        task.status = report.passed ? 'review' : 'changes';
        task.batch = { id: run.batch, ids: reviewed, ...report };
        if (!report.passed) task.note = report.reason || 'Combined review requested changes.';
        this.outcome(task, task.status);
        const row = this.state.ledger.find((e) => e.id === task.attempt);
        if (row) markEvidence(row, coverage(task, this.checks, row.checks || [], report.checks));
        observeQuality(this, run, row);
        if (row)
          row.combined = {
            passed: report.passed,
            decision: report.result?.decision,
            checks: report.checks.map(
              ({ name, pass, ms, changed, metrics, flaky, samples, successes }) => ({
                flaky,
                samples,
                successes,
                name,
                pass,
                ms,
                changed,
                metrics,
              }),
            ),
          };
      }
    }
  }
  outcome(task, status) {
    const row = this.state.ledger.find((e) => e.id === task.attempt);
    if (row) {
      row.outcome = status;
      row.decided = Date.now();
    }
  }
  async execute(job, run) {
    this.writable();
    const task = this.task(job.id);
    const controller = new AbortController();
    this.controllers.set(task.id, controller);
    let bill;
    try {
      task.status = 'running';
      task.note = 'Checking the source index…';
      task.references = [];
      const sources = this.scope(task);
      check(
        JSON.stringify(snapshot(sources)) === JSON.stringify(job.hashes),
        'Source changed since preview.',
      );
      if (run.trial) {
        task.references = [...new Set(job.sample.map((r) => r.file))];
        this.save();
        await delay(1300, undefined, { signal: controller.signal });
        task.status = 'checked';
        return;
      }
      bill = account(this, run, task, job, this.project.route(task));
      if (task.seed) {
        job.seedEdits = seedProposal(this, task, run.index);
        bill.entry.seed = task.seed;
        bill.entry.ignored = true;
      }
      if (this.record)
        bill.tape = {
          calls: [],
          seedEdits: job.seedEdits,
          index: run.index.hash,
          profile: job.profile,
          hard: job.hard,
          guidanceHash: job.guidanceHash,
        };
      task.attempt = bill.entry.id;
      bill.entry.routeReason = job.routeReason;
      bill.entry.batchSize = run.ids.length;
      bill.entry.prepared = !!job.prepared;
      bill.entry.after = task.after;
      bill.entry.impact = job.impact;
      bill.entry.inputs = inputStamp(run.index, task.files);
      if (task.feedback) bill.entry.feedback = task.feedback;
      delete task.recheckPending;
      delete task.recheckedReferences;
      delete task.batch;
      delete task.shared;
      this.save('Started ' + task.title, bill.entry);
      const result = await work(this, task, job, run, sources, bill, controller);
      controller.signal.throwIfAborted();
      markEvidence(bill.entry, coverage(task, this.checks, result.checks));
      const blocked =
        result.reports.some((r) => r.decision === 'changes') ||
        result.checks.some((c) => !c.pass) ||
        result.stalled;
      atomic(
        this.artifact(task.attempt),
        JSON.stringify({
          ...result,
          findings: job.prior.map(([id, summary]) => ({
            id,
            attempt: this.task(id).attempt,
            hash: fingerprint(summary),
          })),
          anchors: anchors(sources, result.proposal),
          hashes: job.hashes,
          policy: this.policy(task),
          checkHash: run.checkHash,
          dependencyStamp: inputStamp(run.index, task.files),
          contextStamp: inputStamp(run.index, [...task.files, ...(bill.entry.references || [])]),
          indexHash: this.checkCount ? run.index.hash : undefined,
        }),
      );
      if (bill.tape && bill.entry.patternStop) bill.tape.stopRound = bill.entry.revisions;
      if (bill.tape && !bill.tape.unsafe && Buffer.byteLength(JSON.stringify(bill.tape)) <= 2097152) {
        atomic(this.artifact(task.attempt, 'replay'), JSON.stringify(bill.tape));
        bill.entry.recorded = true;
      }
      task.status = blocked
        ? 'changes'
        : run.bill || this.checkCount || this.project.sharedSymbols?.length
          ? 'checking'
          : 'review';
      task.note = blocked
        ? result.stalled
          ? 'No progress. Review and revise the brief.'
          : 'Review or verification requested changes.'
        : result.proposal.summary;
    } catch (e) {
      task.status = controller.signal.aborted ? 'stopped' : 'failed';
      task.note = controller.signal.aborted ? 'Stopped by operator.' : message(e);
    } finally {
      this.controllers.delete(task.id);
      if (bill) {
        bill.settle(task.status);
        if (['failed', 'stopped'].includes(task.status)) bill.entry.note = task.note;
        task.lastCost = bill.entry.amount;
        task.held = bill.entry.held;
      }
      this.save(task.title + ' · ' + task.status, bill?.entry);
    }
  }
  review(id) {
    const task = this.task(id);
    check(
      ['review', 'changes', 'applied', 'accepted'].includes(task.status),
      'No proposal for this task.',
    );
    const {
      proposal,
      reports = [],
      checks = [],
      history = [],
      refinement,
      rebased,
    } = this.readArtifact(task.attempt);
    const row = this.state.ledger.find((e) => e.id === task.attempt);
    return {
      ...proposal,
      answers: proposal.checks.some((s) => /^Ask: /i.test(s)) ? this.answers(task) : [],
      advisories: [
        ...(rebased ? ['Rebased locally. Inspect the current source before applying.'] : []),
        ...risk(proposal),
      ],
      coverage: (task.acceptance || []).map((criterion, i) => ({
        criterion,
        evidence: row?.coverage?.[i] || [],
      })),
      refinement,
      reports,
      verification: checks,
      history,
      batch: task.batch,
      attempt: task.attempt,
      ratings: row?.rounds?.map((r) => r.map((x) => x.rating)),
    };
  }
  answers(task) {
    const p = this.project.route(task);
    if ([p, ...(p.chain || [])].some((x) => x.files)) return [];
    return this.state.tasks
      .filter(
        (t) =>
          t.id !== task.id &&
          t.shared &&
          t.sharedBy === p.name &&
          ['accepted', 'applied'].includes(t.status),
      )
      .sort((a, b) => (b.appliedAt || 0) - (a.appliedAt || 0))
      .slice(0, 30)
      .map(({ id, title, shared, attempt }) => ({ id, title, shared, attempt }));
  }
  writeFiles(changes, originals) {
    this.writable();
    prepare(this, changes, originals);
    const written = [];
    try {
      for (const [file, text] of changes) {
        check(
          this.scope({ files: [file] }).get(file) === originals.get(file),
          'File changed. Re-run the task.',
        );
        atomic(this.catalog.get(file), text);
        written.push(file);
      }
    } catch (error) {
      for (const file of written) {
        if (readFileSync(this.catalog.get(file), 'utf8') === changes.get(file))
          atomic(this.catalog.get(file), originals.get(file));
      }
      throw error;
    }
  }
  policy(task) {
    const paths = task.files.map((f) => this.catalog.get(f));
    const policy = [this.project.reviewers, paths];
    if (this.project.reviewers.some((r) => r.areas))
      policy.push(reviewTeam(this.project, task).map((r) => r.id));
    if (this.project.isolateWorkers) policy.push('worktree-v1');
    if (this.project.rules.length) policy.push(this.project.rules);
    if (this.project.escalateHard || this.project.sharedSymbols?.length)
      policy.push(this.project.escalateHard, this.project.sharedSymbols);
    if (this.plugins.manifest || task.testFiles?.length)
      policy.push(this.plugins.manifest, task.testFiles);
    if (this.project.escalator || this.project.consistency.length)
      policy.push(this.project.escalator, this.project.consistency);

    if (this.project.finalProfile || this.checks) policy.push(this.project.finalProfile, this.checks);
    return snapshot(new Map([['policy', JSON.stringify(policy)]])).policy;
  }
  group(task) {
    if (task.integrated)
      return task.integrated.map((id) => {
        const t = this.task(id);
        check(JSON.stringify(t.integrated) === JSON.stringify(task.integrated), 'Integration changed.');
        return t;
      });
    if (!task.batch?.passed) return [task];
    return task.batch.ids.map((id) => {
      const t = this.task(id);
      check(t.batch?.id === task.batch.id, 'The reviewed batch changed.');
      return t;
    });
  }
  apply(task, group = this.group(task), preview = false) {
    if (!preview) this.writable();
    const originals = new Map(),
      combined = new Map(),
      pending = [];
    const currentIndex = this.index();
    const hash = this.checkCount ? currentIndex.hash : undefined;
    for (const t of group) {
      check(
        !t.recheckPending && t.status === 'review' && !blockers(t, this.state.tasks).length,
        'Open the current proposal first.',
      );
      const {
        proposal,
        hashes,
        reports = [],
        policy,
        checkHash,
        contextStamp,
        findings: evidenceNotes = [],
        indexHash,
        checks = [],
      } = this.readArtifact(t.attempt);
      check(
        (policy
          ? policy === this.policy(t)
          : !this.project.reviewers.length && !this.checkCount && !t.testFiles?.length) &&
          (!this.project.sharedSymbols?.length || t.batch?.passed) &&
          (!this.project.finalReviewer || t.batch?.result?.decision === 'approve') &&
          checkHash === checkSnapshot(this.root, this.checks)?.hash &&
          indexHash === hash &&
          (!this.checkCount ||
            (t.batch?.passed &&
              checks.length === this.checkCount &&
              checks.every((c) => c.pass && (!c.deferred || t.batch.ids.length > 1)) &&
              (t.batch.ids.length === 1 ||
                (t.batch.checks.length === this.checkCount &&
                  t.batch.checks.every((c) => c.pass && !c.deferred))))) &&
          (!this.project.escalator ||
            !reports.some((r) => r.confidence === 'low') ||
            reports.some((r) => r.id === 'escalation')) &&
          reports.every((r) => r.decision === 'approve') &&
          reviewTeam(this.project, t).every((r) => reports.some((p) => p.id === r.id)),
        'Review requirements or checked sources changed. Reject and run again.',
      );
      for (const src of evidenceNotes) {
        const current = this.task(src.id);
        check(
          ['applied', 'accepted'].includes(current.status) &&
            current.attempt === src.attempt &&
            current.shared &&
            fingerprint(current.shared) === src.hash,
          'An approved finding changed. Regenerate the proposal.',
        );
      }
      const sources = this.scope(t);
      check(
        JSON.stringify(snapshot(sources)) === JSON.stringify(hashes),
        'Source changed. Reject and regenerate this proposal.',
      );
      const attempt = this.state.ledger.find((e) => e.id === t.attempt);
      check(
        !contextStamp ||
          contextStamp === inputStamp(currentIndex, [...t.files, ...(attempt?.references || [])]),
        'Reference or dependency changed. Recheck locally before applying.',
      );
      const changes = assemble(sources, proposal);
      const prior = [...changes.keys()].map((name) => [name, sources.get(name)]);
      if (changes.size && !preview)
        atomic(this.artifact(t.attempt, 'backup'), JSON.stringify({ prior, after: snapshot(changes) }));
      for (const [name, text] of changes) {
        check(!combined.has(name), 'Conflicting proposed edits.');
        originals.set(name, sources.get(name));
        combined.set(name, text);
      }
      pending.push({ t, summary: proposal.summary, status: changes.size ? 'applied' : 'accepted' });
    }
    if (preview) return { combined, originals, pending, currentIndex };
    this.writeFiles(combined, originals);
    const current = this.index();
    for (const { t, status, summary } of pending) {
      t.status = status;
      t.appliedAt = Date.now();
      if (!sensitive(summary)) t.shared = summary.slice(0, 400);
      this.outcome(t, status);
      delete t.feedback;
      const row = this.state.ledger.find((e) => e.id === t.attempt);
      if (row) {
        if (!row.switches?.length) t.sharedBy = row.profile;
        else delete t.sharedBy;
        row.vote = 'approve';
        row.inputs = inputStamp(current, [...t.files, ...(row.references || [])]);
      }
    }
  }
  undo(task, group = this.group(task)) {
    this.writable();
    check(task.status === 'applied', 'Nothing to restore.');
    const restore = new Map(),
      all = new Map();
    for (const t of group) {
      if (t.status === 'accepted') continue;
      check(t.status === 'applied', 'Batch changed.');
      const { prior, after } = this.readArtifact(t.attempt, 'backup');
      const current = this.scope({ files: prior.map(([name]) => name) });
      check(
        JSON.stringify(snapshot(current)) === JSON.stringify(after),
        'A file changed after approval. Restore from the local backup manually.',
      );
      for (const [file, text] of prior) {
        restore.set(file, text);
        all.set(file, current.get(file));
      }
    }
    this.writeFiles(restore, all);
    for (const t of group) {
      t.status = 'queued';
      t.note = 'Restored the original files.';
      delete t.batch;
      delete t.integrated;
      delete t.seed;
      delete t.shared;
      this.outcome(t, 'undone');
      const row = this.state.ledger.find((e) => e.id === t.attempt);
      if (row) delete row.vote;
    }
  }
  command(action, data) {
    if (action === 'completion') return completion(this, data?.since);
    if (action === 'billing') return billingPreview(this, data.records);
    if (action === 'history') return receipts(this, data);
    if (action === 'replan') return nextSteps(this);
    if (action === 'summary') return { ...summary(this), history: receipts(this) };

    if (action === 'pulse') return pulse(this);
    if (action === 'rollingStatus') return rollingStatus(this);
    if (action === 'canaryPreview')
      return prepareRolling(this, this.index(), this.state.revision, true).preview;
    if (action === 'rollingPreview') return prepareRolling(this, this.index()).preview;
    if (action === 'inbox') return inbox(this);
    if (action === 'simulate') return simulateBudget(this, data.amounts);
    if (action === 'insights') return learningReport(this);
    if (action === 'candidate') {
      const proposal =
        this.candidates?.get(data.id) ??
        (this.state.ledger.some((r) => r.id === data.id && r.benchmark?.winner)
          ? winner(this, data.id).proposal
          : null);
      check(proposal, 'Candidate no longer available.');
      return proposal;
    }
    if (action === 'pair') return viewPair(this, data.id);
    if (action === 'recipes') return recipes;
    if (action === 'portfolio') return this.portfolio?.() ?? [];
    if (action === 'optimize')
      return optimize(this, data?.quick ? { limit: data.sample ? 1 : 32, depth: true } : {});
    if (action === 'architecture') return architecture(this);
    if (action === 'forecast') return forecast(this);
    if (action === 'report') return report(this);
    if (action === 'results') return results(this);
    if (action === 'log') return log(this, data.id);
    if (action === 'health') return health(this);
    if (action === 'knowledge') return { lessons: this.notes(), decisions: evidence(this) };
    if (action === 'stats') return this.stats();
    this.writable();
    if (action === 'pauseRolling') return this.pauseRolling();
    if (action === 'startRolling')
      return this.startRolling(data.token, data.canary === true, data.confirmUSD, data.editApproval);
    if (action === 'stopAll') {
      if (this.stopAll) return this.stopAll();
      if (!this.run) return { requested: 0 };
      this.stop();
      return { requested: 1 };
    }
    if (action === 'stop') {
      this.stop();
      return;
    }
    check(!this.rechecking && !this.run, 'Wait for this run to finish.');
    if (action === 'studioDefaults') {
      check(this.defaultsStore && typeof data.flags === 'string', 'Settings unavailable.');
      const result = this.defaultsStore(data.flags);
      this.save('Studio defaults updated for future sessions');
      return result;
    }
    if (action === 'integrationPreview') return combine(this, { ids: data.ids });
    if (action === 'integrate') {
      check(typeof data.token === 'string', 'Preview the integration first.');
      return combine(this, data);
    }
    if (action === 'selectWinner') return selectWinner(this, data.id);
    if (action === 'resolveDraft') return resolveDraft(this, data);
    if (action === 'rateFinding') {
      const row = this.state.ledger.find((e) => e.id === data.attempt);
      const finding =
        Number.isInteger(data.round) &&
        Number.isInteger(data.position) &&
        row?.rounds?.[data.round]?.[data.position];
      check(
        finding?.decision === 'changes' && ['useful', 'unnecessary', 'clear'].includes(data.rating),
        'Select a review finding.',
      );
      finding.rating = data.rating === 'clear' ? undefined : data.rating;
      this.save('Updated reviewer assessment');
      return;
    }
    if (action === 'fuse') return fuse(this, data);
    if (action === 'unmerge') return unmerge(this, data.id);
    if (action === 'cleanup') return retention(this, data.days, data.approval);
    if (action === 'rebase') return rebase(this, data);
    if (action === 'rebaseGroup') return revalidate(this, data.id, false, data);
    if (action === 'revalidate') return revalidate(this, data.id);
    if (action === 'holdAndRecheck') return revalidate(this, data.id, true);
    if (action === 'gitPreview' || action === 'gitCommit')
      return branch(this, data, action === 'gitCommit');
    if (action === 'remember') return remember(this, data);
    if (action === 'ignore') {
      const r = this.state.ledger.find((x) => x.id === data.id && x.files);
      check(r && typeof data.ignored === 'boolean', 'Unknown decision.');
      r.ignored = data.ignored;
      this.save('Updated routing history');
      return;
    }
    if (action === 'comparePreview') return comparePreview(this, data);
    if (action === 'compare') return compare(this, data);
    if (action === 'receipt') return estimateReceipt(this, data);
    if (action === 'reconcile') {
      const result = reconcile(this, data);
      this.pool?.sync();
      return result;
    }
    if (action === 'reruns') return choices(this);
    if (action === 'followup') {
      const original = this.task(data.id);
      check(
        choices(this).some((c) => c.id === original.id && c.followup),
        'This task has no new inputs.',
      );
      const { area, phase, title, brief, files, after, acceptance, focus, provider } = original;
      const task = {
        id: randomUUID(),
        area,
        phase,
        title: ('Recheck · ' + title).slice(0, 85),
        brief,
        files,
        after,
        acceptance,
        focus,
        provider,
        status: 'queued',
        followup: original.attempt,
        family: inherit(original),
        priority: original.priority,
        contextGroup: original.contextGroup,
        packs: original.packs,
        specialist: original.specialist,
        refine: original.refine,
        testFiles: original.testFiles,
      };
      estimateJob(task, this.scope(task), this.index(), this.project, false, this.state.tasks);
      this.state.tasks.push(task);
      this.save('Queued ' + task.title);
      return task.id;
    }
    if (action === 'context') return contextPreview(this, data.id);
    if (action === 'suggest') return this.suggest();
    if (action === 'preview') return this.plan(data.ids, data.trial);
    if (action === 'start') {
      this.start(data);
      return;
    }
    if (action === 'connect') {
      const profile = this.profiles.find((p) => p.name === (data.profile ?? this.primary.name));
      check(
        profile?.keyEnv &&
          typeof data.key === 'string' &&
          (!data.key || /^[!-~]{1,512}$/.test(data.key)),
        'Enter a provider key.',
      );
      this.lookups.clear();
      const name = profile.name;
      if (data.persist === true) {
        check(this.credentials, 'Saved keys are unavailable here.');
        try {
          this.credentials.write(this.root, profile, data.key);
        } catch {
          throw Error(
            'Could not update the private key store. Check your account permissions or use a session key.',
          );
        }
        if (data.key) this.savedKeys.add(name);
        else this.savedKeys.delete(name);
        const value = data.key || this.environmentKeys.get(name) || '';
        this.keys.set(name, value);
        this.keySources.set(name, data.key ? 'saved' : value ? 'environment' : 'missing');
        this.save(data.key ? 'Saved profile key' : 'Removed saved profile key');
      } else {
        this.keys.set(name, data.key);
        this.keySources.set(name, data.key ? 'session' : 'missing');
        this.save(data.key ? 'Session key set' : 'Session key removed');
      }
      return;
    }
    if (action === 'settings') {
      const next = settings({
        ...this.state.settings,
        ...data,
        task: data.task === null ? undefined : (data.task ?? this.state.settings.task),
      });
      if (next.overall !== undefined && data.overall !== undefined) this.setOverall?.(next.overall);
      this.state.settings = next;
      this.save('Updated limits');
      return;
    }
    if (action === 'save') {
      const { title, brief, phase, files } = data;
      check(
        clean(title, 85) && clean(brief, 2400) && this.project.phases.some((p) => p.id === phase),
        'Check the title, phase and task instructions.',
      );
      check(!sensitive(title) && !sensitive(brief), 'Remove credentials from task instructions.');
      const t = data.id ? this.task(data.id) : { id: randomUUID(), area: 'Custom', status: 'queued' };
      check(
        (t.attempt || !this.state.fusions?.some((f) => f[0].id === t.id)) && editable(t),
        'Restore separate assignments before editing a combined task.',
      );
      const next = {
        ...t,
        ...(!data.id && data.family ? { family: data.family } : {}),
        title: title.trim(),
        brief: brief.trim(),
        phase,
        files,
        status: 'queued',
        note: '',
      };
      delete next.seed;
      next.focus = Object.fromEntries(
        Object.entries(t.focus || {}).filter(([file]) => files?.includes(file)),
      );
      if (data.maxUSD === null) delete next.maxUSD;
      else if (data.maxUSD !== undefined) next.maxUSD = data.maxUSD;
      if (data.priority !== undefined) next.priority = data.priority;
      if (data.area !== undefined) {
        check(clean(data.area, 80) && !sensitive(data.area), 'Use a short task area.');
        next.area = data.area.trim();
      }
      if (data.contextGroup !== undefined) next.contextGroup = data.contextGroup || undefined;
      if (data.specialist !== undefined) next.specialist = data.specialist || undefined;
      if (data.testFiles !== undefined) next.testFiles = data.testFiles;
      if (data.refine !== undefined) next.refine = data.refine;
      if (data.after !== undefined) next.after = data.after;
      if (data.acceptance !== undefined) next.acceptance = data.acceptance;
      if (data.provider !== undefined) next.provider = data.provider || undefined;
      validateGraph([...this.state.tasks.filter((row) => row !== t), next], this.project.phases);
      estimateJob(next, this.scope(next), this.index(), this.project, false, this.state.tasks);
      if (data.id) Object.assign(t, next);
      else this.state.tasks.push(next);
      this.save('Saved ' + next.title);
      return;
    }
    const t = this.task(data.id);
    if (action === 'splitPreview' || action === 'split') {
      check(!this.state.fusions?.some((f) => f[0].id === t.id), 'Restore the original tasks first.');
      const parts = splitTask(this, t, action === 'split', data.token);
      if (action === 'split') this.save('Split ' + t.title + ' into ' + parts.tasks.length + ' tasks');
      return parts;
    }
    if (action === 'checkpoint') return checkpoint(this, t).map((p) => p.id);
    if (['apply', 'undo', 'restoreRun'].includes(action)) {
      try {
        receipt(this, 'requested-' + action, { task: t.id, attempt: t.attempt });
        if (action === 'apply') this.apply(t);
        else if (action === 'undo') this.undo(t);
        else {
          const group = checkpoint(this, t);
          check(
            group.length && JSON.stringify(group.map((p) => p.id)) === JSON.stringify(data.ids),
            'Run changed. Check the restore list.',
          );
          this.undo(t, group);
        }
        this.save(t.title + ' · ' + t.status);
        recover(this);
        receipt(this, action, { task: t.id, attempt: t.attempt, status: t.status });
        if (action === 'apply' && this.project.draftFollowups)
          for (const member of this.group(t))
            followups(this, member, this.readArtifact(member.attempt).proposal);
      } catch (e) {
        this.state = JSON.parse(readFileSync(this.path, 'utf8'));
        recover(this);
        throw e;
      }
      return;
    }
    if (action === 'skip' && editable(t)) t.status = 'skipped';
    else if (
      action === 'reset' &&
      ['skipped', 'review', 'changes', 'accepted', 'stopped', 'failed'].includes(t.status)
    ) {
      const feedback = data.feedback?.trim() || '';
      check(
        !feedback ||
          (clean(feedback, 800) && !sensitive(feedback) && ['review', 'changes'].includes(t.status)),
        'Use up to 800 characters of non-sensitive reviewer feedback.',
      );
      if (data.answer) {
        check(
          ['changes', 'review'].includes(t.status) &&
            this.review(t.id).answers.some((a) => a.id === data.answer),
          'Choose a current approved answer.',
        );
        t.answer = { id: data.answer, attempt: this.task(data.answer).attempt };
      } else delete t.answer;
      const group = this.group(t);
      check(
        group.every((p) => p.status !== 'applied'),
        'Undo this batch before requeueing.',
      );
      for (const p of group) {
        if (['review', 'changes'].includes(p.status)) {
          this.outcome(p, 'rejected');
          const row = this.state.ledger.find((e) => e.id === p.attempt);
          if (row) {
            row.reason = feedback || undefined;
            if (['changes', 'approve'].includes(data.vote)) row.vote = data.vote;
          }
          p.feedback = feedback || undefined;
        }
        p.status = 'queued';
        p.note = '';
        delete p.batch;
        delete p.seed;
        delete p.shared;
      }
    } else throw Error('Task action unavailable.');
    this.save(t.title + ' · ' + t.status);
  }
}
