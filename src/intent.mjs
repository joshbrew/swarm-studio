import { readdirSync } from 'node:fs';
import { check, sensitive } from './proposals.mjs';

export function interview(root) {
  const entries = readdirSync(root, { withFileTypes: true });
  const has = (name) => entries.some((e) => e.isFile() && e.name === name);
  const folders = entries
    .filter(
      (e) =>
        e.isDirectory() &&
        /^(src|app|lib|web|packages|apps|server|client|test|tests|ui|components)$/.test(e.name),
    )
    .map((e) => e.name);
  const configured = has('swarm.config.json');
  return {
    configured,
    folders,
    signals: [
      'package.json',
      'tsconfig.json',
      'pnpm-lock.yaml',
      'yarn.lock',
      'package-lock.json',
      'bun.lock',
      'AGENTS.md',
    ].filter(has),
    questions: [
      'What outcome would count as done?',
      ...(!configured
        ? [
            ...(!folders.length ? ['Which folders may workers edit?'] : []),
            'What spending limits should I use overall, for this project and per task?',
          ]
        : []),
    ],
    next: configured
      ? 'Read --brief and reuse saved settings.'
      : 'Suggest sources and review rules, then rehearse for free.',
    instruction:
      'Use answers already in chat. Ask only for missing decisions. Spending and applying each need approval.',
  };
}

export function rulesFor(lines = [], reviewers = []) {
  check(Array.isArray(lines) && lines.length <= 32, 'Provide up to 32 policy sentences.');
  return lines.map((line) => {
    check(
      typeof line === 'string' && line.length <= 100 && !sensitive(line),
      'Use short policy sentences.',
    );
    const match =
      /^(never touch|prioritize|require (two|three|[1-9]|one) reviewers? for) ([a-z0-9][a-z0-9 _/-]*)[.!]?$/i.exec(
        line.trim(),
      );
    check(
      match,
      'Unsupported rule. Try “Never touch authentication”, “Prioritize mobile” or “Require two reviewers for payments”.',
    );
    const [, verb, num, term] = match;
    const count = { one: 1, two: 2, three: 3 }[num?.toLowerCase()] || Number(num) || 0;
    check(
      count <= reviewers.length,
      'Configure enough reviewers for the requested policy. All configured reviewers must approve.',
    );
    const key = term.toLowerCase().trim();
    return {
      action: count ? 'review' : verb.toLowerCase().startsWith('never') ? 'exclude' : 'first',
      count,
      key,
    };
  });
}
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
function matches(rule, value) {
  const k = norm(rule.key);
  return (
    norm(value).includes(k) || (k === 'authentication' && /auth|login|sign[ -]?in|session/i.test(value))
  );
}
export function excluded(project, ...paths) {
  return project.rules?.some((r) => r.action === 'exclude' && paths.some((path) => matches(r, path)));
}
export function enforce(project, t) {
  for (const rule of project.rules || []) {
    if (rule.action === 'first') continue;
    if (rule.action === 'exclude')
      check(!t.files.some((f) => matches(rule, f)), 'File excluded by policy.');
    else if (matches(rule, [t.area, t.title, ...t.files, t.brief].join(' ')))
      check(project.reviewers.length >= rule.count, 'Review policy is unmet.');
  }
}
export function priority(project, t) {
  return project.rules?.some(
    (r) => r.action === 'first' && matches(r, [t.area, t.title, ...t.files, t.brief].join(' ')),
  )
    ? 6
    : (t.priority ?? 3);
}

// A scoped reviewer is optional only outside its area. Mandatory roles and their dependencies stay in the plan.
export function reviewTeam(project, task) {
  const all = project.reviewers;
  if (!task || !all.some((r) => r.areas)) return all;
  const text = [task.area, task.title, task.brief, ...task.files].join(' ');
  if (
    /auth|permission|payment|billing|secret|security|migration|credential|refund|session/i.test(text) ||
    project.rules?.some((r) => r.count && matches(r, text))
  )
    return all;
  const lead = project.teamChoice?.(project.teamLeads, task.area);
  const selected = new Set(
    all
      .filter(
        (r) =>
          !r.areas ||
          r.independent ||
          r.id === lead ||
          r.areas.some((a) => task.area === a || task.area?.startsWith(a + '/')),
      )
      .map((r) => r.id),
  );
  if (!selected.size) return all;
  for (let i = all.length - 1; i >= 0; i--)
    if (selected.has(all[i].id)) for (const id of all[i].after) selected.add(id);
  return all.filter((r) => selected.has(r.id));
}
