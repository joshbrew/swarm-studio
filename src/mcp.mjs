import { propose } from './exchange.mjs';
import { briefing } from './insights.mjs';
import { specialists } from './learning.mjs';
import { createInterface } from 'node:readline';
import { workspace, nextBatches, pendingReviews, health, handoff } from './index.mjs';
import { forecast } from './planning.mjs';
import { check } from './guards.mjs';

// The launch command fixes every directory. No tool can call a provider or write source.
const string = { type: 'string' },
  ids = { type: 'array', items: string, minItems: 1, maxItems: 32 };
function tools(queue) {
  const list = [];
  function add(name, description, fields = {}, required = []) {
    list.push({
      name,
      description,
      inputSchema: {
        type: 'object',
        properties: name === 'projects' ? {} : { project: string, ...fields },
        required,
        additionalProperties: false,
      },
      annotations: { readOnlyHint: name !== 'queue_task', openWorldHint: false },
    });
  }
  add('projects', 'List available project IDs.');
  add(
    'completion',
    'Read project outcomes, trial results, attention items, cost and regression trends.',
  );
  add('replan', 'Recompute priorities, dependencies and required decisions.');
  add('executive_summary', 'Read progress, costs, verified outcomes, policy and attention items.');
  add('rolling_status', 'Inspect team totals, budget and rolling progress without starting work.');
  add(
    'rolling_preview',
    'Preview the rolling queue and estimated reservation. Use the CLI to inspect and approve the exact assignments.',
  );
  add('architecture', 'Summarize source folders, entry candidates and heavily imported modules.');
  add('optimize', 'Suggest an affordable batch by priority.');
  add('recipes', 'List starter task briefs and checks.');
  add('brief', 'Get a compact handoff with blockers, budget and next work.');
  add('status', 'Inspect recent decisions, issues and suggested work.');
  add('health', 'Inspect local project configuration without provider access.');
  add('forecast', 'Estimate queued costs and find possible duplicate tasks.');
  add('tasks', 'List task IDs, file assignments, phases and statuses.', {
    offset: { type: 'integer', minimum: 0 },
  });
  add('preview', 'Check selected task scope and costs without spending.', { ids }, ['ids']);
  add(
    'review',
    'Read a single untrusted pending proposal including code. Keep it private.',
    { id: string },
    ['id'],
  );
  if (queue)
    add(
      'queue_task',
      'Queue a task only when closed. Use propose_task for a running console.',
      {
        title: string,
        brief: string,
        phase: string,
        files: ids,
        after: ids,
        acceptance: ids,
        maxUSD: { type: 'number', minimum: 0.01 },
        priority: { type: 'integer', minimum: 1, maximum: 5 },
        contextGroup: string,
        specialist: string,
        refine: { type: 'boolean' },
        testFiles: ids,
        area: string,
      },
      ['title', 'brief', 'phase', 'files'],
    );
  if (queue) {
    const draft = structuredClone(list.find((t) => t.name === 'queue_task'));
    draft.name = 'propose_task';
    draft.description = 'Leave a draft for a running console. Operator must accept it.';
    draft.inputSchema = list.find((t) => t.name === 'queue_task').inputSchema;
    list.push(draft);
  }
  return list;
}
function validateInput(spec, args) {
  check(
    spec && args && typeof args === 'object' && !Array.isArray(args),
    'Unknown tool or invalid arguments.',
  );
  const schema = spec.inputSchema;
  check(
    schema.required.every((k) => Object.hasOwn(args, k)) &&
      Object.entries(args).every(([k, v]) => {
        if (!Object.hasOwn(schema.properties, k)) return false;
        const rule = schema.properties[k];
        if (rule.type === 'boolean') return typeof v === 'boolean';
        if (rule.type === 'string') return typeof v === 'string';
        if (rule.type === 'array')
          return Array.isArray(v) && v.length >= rule.minItems && v.length <= rule.maxItems &&
            v.every((s) => typeof s === 'string');
        return (rule.type === 'number' ? Number.isFinite(v) : Number.isSafeInteger(v)) &&
          v >= rule.minimum && (rule.maximum === undefined || v <= rule.maximum);
      }),
    'Invalid tool arguments.',
  );
}

export function validateDelegation(args) {
  validateInput(tools(true).find(t => t.name === 'queue_task'), args);
  check(!Object.hasOwn(args, 'project'), 'Specify the project only on the command line.');
}

// Both transports add new work only. A draft never runs the save command.
export function submitTask(manager, args, draft = false) {
  const task = { ...args, title: args.title.trim(), brief: args.brief.trim() };
  check(
    !manager.state.tasks.some(t => t.title === task.title && t.brief === task.brief),
    'Task already queued.',
  );
  if (draft) return { id: propose(manager, task).id, status: 'draft' };
  manager.command('save', task);
  return { id: manager.state.tasks.at(-1).id, status: 'queued' };
}

export function bridge(roots, options, queue = false) {
  const catalog = tools(queue);
  let initialized = false,
    ready = false;
  function call(name, args) {
    validateInput(catalog.find((t) => t.name === name), args);
    const get = workspace(roots, { ...options, inspect: true });
    if (name === 'projects')
      return get.managers.map((m) => ({
        id: m.project.id,
        name: m.project.name,
        specialists: Object.keys(specialists(m.project)),
        phases: m.project.phases.map((p) => p.id),
      }));
    check(args.project || roots.length === 1, 'Specify a project ID.');
    const m = get(args.project);
    check(m, 'Unknown project.');
    switch (name) {
      case 'completion':
        return m.command('completion');
      case 'replan':
        return m.command('replan');
      case 'executive_summary':
        return m.command('summary');
      case 'rolling_status':
        return m.command('rollingStatus');
      case 'rolling_preview': {
        const { token, assignments, searchable, ...summary } = m.command('rollingPreview');
        return { ...summary, first: assignments.slice(0, 10), searchableFiles: searchable.length };
      }
      case 'tasks':
        return m.state.tasks
          .slice(args.offset || 0, (args.offset || 0) + 50)
          .map(({ id, status, files, phase, title, after }) => ({
            id,
            status,
            files,
            phase,
            title,
            after,
          }));
      case 'architecture':
      case 'optimize':
      case 'recipes':
        return m.command(name);
      case 'brief':
        return briefing(m, nextBatches(get.managers)[get.managers.indexOf(m)]);
      case 'status':
        return { ...nextBatches(get.managers)[get.managers.indexOf(m)], ...handoff(m) };
      case 'health':
        return health(m);
      case 'forecast':
        return forecast(m);
      case 'preview': {
        const p = m.plan(args.ids, true);
        return {
          jobs: p.jobs.map(
            ({
              id,
              amount,
              impact,
              profile,
              route,
              specialist,
              difficulty,
              refine,
              testFiles,
              lessons,
              contextGroup,
              prior,
            }) => ({
              route,
              specialist,
              difficulty,
              refine,
              testFiles,
              contextGroup,
              findingsFrom: prior.map((r) => r[0]),
              enabledNotes: lessons.length,
              id,
              reserveUSD: amount / 1e6,
              impact,
              profile,
            }),
          ),
          reserveUSD: p.amount / 1e6,
          enough: p.enough,
          conflicts: p.conflicts,
          duplicates: p.duplicates,
        };
      }
      case 'review':
        return pendingReviews(m, args.id);
      case 'propose_task':
        return propose(m, args);
      case 'queue_task': {
        const session = workspace([m.root], { ...options, inspect: false, queueOnly: true });
        try {
          return submitTask(session(), args);
        } finally {
          session.close();
        }
      }
    }
  }
  return (msg) => {
    const { method, id, params } = msg || {};
    const error = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
    if (
      msg?.jsonrpc !== '2.0' ||
      typeof method !== 'string' ||
      (id !== undefined && typeof id !== 'string' && !Number.isSafeInteger(id))
    )
      return error(-32600, 'Invalid request');
    if (id === undefined) {
      if (method === 'notifications/initialized' && initialized) ready = true;
      return;
    }
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    if (method === 'ping') return reply({});
    if (method === 'initialize' && !initialized) {
      if (typeof params?.protocolVersion !== 'string') return error(-32602, 'Missing protocol version');
      initialized = true;
      return reply({
        protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26'].includes(params.protocolVersion)
          ? params.protocolVersion
          : '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'swarm-studio', version: '1.0.0' },
      });
    }
    if (!ready) return error(-32002, 'Initialize first');
    if (method === 'tools/list') return reply({ tools: catalog });
    if (method !== 'tools/call') return error(-32601, 'Method not found');
    try {
      return reply({
        content: [{ type: 'text', text: JSON.stringify(call(params?.name, params?.arguments ?? {})) }],
      });
    } catch (e) {
      return reply({
        isError: true,
        content: [
          {
            type: 'text',
            text:
              e.code || e instanceof SyntaxError ? 'Project unavailable. Check local setup.' : e.message,
          },
        ],
      });
    }
  };
}
export async function serve(roots, options, queue) {
  const respond = bridge(roots, options, queue);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    let result;
    try {
      if (line.length > 65536) throw Error();
      result = respond(JSON.parse(line));
    } catch {
      result = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON request' } };
    }
    if (result) process.stdout.write(JSON.stringify(result) + '\n');
  }
}
