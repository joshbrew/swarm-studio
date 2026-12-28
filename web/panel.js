const $ = (id) => document.getElementById(id);
const key = 'swarm-studio';
const studioTitle = document.title;
let projectId = new URLSearchParams(location.search).get('project') || undefined;
if (location.hash) {
  sessionStorage.setItem(key, location.hash.slice(1));
  history.replaceState(null, '', '/');
}
const token = sessionStorage.getItem(key);
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const money = (n) => '$' + (n / 1e6).toFixed(n > 0 && n < 10000 ? 6 : 2);
const paths = {
  desktop: 'M3 4h18v13H3zM8 21h8M12 17v4',
  mobile: 'M6 2h12v20H6zM11 18h2',
  budget: 'M3 6h18v14H3zM3 6l14-3v3M21 11h-6v4h6',
  right: 'M9 6l6 6-6 6',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  tasks: 'M3 6l2 2 4-5M12 6h9M3 16l2 2 4-5M12 16h9',
  model: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
  play: 'M6 4l13 8-13 8z',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3',
};
const icon = (name) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
const states = {
  queued: 'Queued',
  changes: 'Changes requested',
  waiting: 'Waiting',
  running: 'Working',
  checked: 'Checked',
  checking: 'Checking',
  review: 'Review',
  stopped: 'Stopped',
  failed: 'Failed',
  accepted: 'Accepted',
  applied: 'Applied',
  skipped: 'Skipped',
};
const badge = (t) => `<span class="badge ${t.status}">${states[t.status]}</span>`;
const canRun = (t) => !t.blockedBy?.length && ['queued', 'failed', 'stopped'].includes(t.status);
const complete = (t) => ['applied', 'accepted', 'skipped'].includes(t.status);
let state,
  taskMap = new Map(),
  phase,
  active,
  selected = new Set(),
  timer,
  busy = false,
  confirmation,
  editId;
const find = (id) => taskMap.get(id);
const list = () => state.tasks.filter((t) => t.phase === phase);
const currentPhase = () => state.phases.find((p) => p.id === phase);
const locked = () => !!currentPhase()?.blockedBy;
const providerName = (p) =>
  p.type === 'anthropic' ? 'Claude · Anthropic' :
  p.type === 'openai' ? 'OpenAI' :
  p.url === 'http://127.0.0.1:1337/v1/chat/completions' ? 'Jan · OpenAI-compatible' :
  'OpenAI-compatible';
const profileLabel = (p) =>
  esc(
    p.name +
      ' · ' +
      providerName(p) +
      ' · ' +
      p.model +
      (p.image ? ' · Offline container ' + p.image.slice(0, 19) : p.url ? ' · ' + p.url : ''),
  );
const team = () =>
  '<p>' +
  state.revisions +
  ' revision rounds allowed · ' +
  esc(state.finalReviewer ? 'Combined reviewer ' + state.finalReviewer : 'Individual review') +
  '</p>' +
  (state.escalation
    ? '<p>Low confidence or disagreement adds a review by ' + esc(state.escalation) + '</p>'
    : '') +
  (state.gates?.length
    ? '<details><summary>Quality limits</summary><pre>' +
      esc(JSON.stringify(state.gates, null, 2)) +
      '</pre></details>'
    : '') +
  (state.verification
    ? '<p>Approved local checks · ' + state.verification.map(esc).join(' · ') + '</p>'
    : '') +
  (state.memory.length
    ? '<details><summary>Project notes</summary>' +
      state.memory.map((n) => '<p>' + esc(n) + '</p>').join('') +
      '</details>'
    : '') +
  (state.extensions
    ? '<details><summary>Trusted extensions</summary><pre>' +
      esc(JSON.stringify(state.extensions, null, 2)) +
      '</pre></details>'
    : '') +
  state.profiles
    .map(
      (p) =>
        `<p><b>${profileLabel(p)}</b>${p.fallbacks?.length ? ' · Fallback order ' + p.fallbacks.map(esc).join(' → ') : ''}<br>USD per million tokens · ${p.rates[0]} input / ${p.rates[1]} output · ${esc(p.keyEnv || 'No key required') + (p.rpm ? ' · ' + p.rpm + ' requests/min' : '') + (p.parallel ? ' · ' + p.parallel + ' in flight' : '')}</p>${p.files ? '<details><summary>Allowed files · ' + p.files.length + '</summary><pre class="accessList">' + (p.files.map(esc).join('\n') || 'None') + '</pre></details>' : ''}`,
    )
    .join('') +
  state.reviewers
    .map(
      (r) =>
        `<p><strong>${esc(r.id)}</strong> · ${esc(r.profile.name)} · after ${esc(r.after.join(', ') || 'worker')}<br>${esc(r.brief)}</p>`,
    )
    .join('') +
  (state.missingModels.length
    ? '<p>Set a model ID in swarm.config.json for ' +
      state.missingModels.map(esc).join(', ') +
      ' and reopen. Rehearsals are available.</p>'
    : '') +
  (state.missingKeys.length
    ? '<p>Missing keys · ' + state.missingKeys.map(esc).join(', ') + '</p>'
    : '');
const dialog = $('modal');
dialog.addEventListener('close', () => {
  if (!dialog.open && $('secret')) $('secret').value = '';
});
function notify(message) {
  if (dialog.open) {
    $('issue').textContent = message;
    $('issue').hidden = false;
    return;
  }
  clearTimeout(timer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  timer = setTimeout(() => ($('toast').hidden = true), 4700);
}
async function send(action, data = {}) {
  if (['startRolling', 'start', 'compare'].includes(action) && $('confirmCost'))
    data = { ...data, confirmUSD: $('confirmCost').value.trim() };
  const res = await fetch(action === 'billing' ? '/billing' : '/control', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({
      action,
      tree: $('pulse').open,
      projectId,
      batch: action === 'state' ? state?.run?.batch : undefined,
      workspaceRevision: state?.workspaceRevision,
      revision: state?.revision,
      ...data,
    }),
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || 'Could not update the queue.');
  return result;
}
function draw(next) {
  if (!next || next.unchanged || (state && state.revision > next.revision)) return;
  if (next.delta) {
    if (next.run.batch !== state?.run?.batch) return;
    const changed = new Map(next.tasks.map((t) => [t.id, t]));
    next.tasks = state.tasks.map((t) => changed.get(t.id) ?? t);
    next.files = state.files;
    next.resume = state.resume;
    next.run.ids = state.run.ids;
  }
  state = next;
  taskMap = new Map(state.tasks.map((t) => [t.id, t]));
  projectId = state.projectId;
  phase ??=
    state.phases.find((p) => !p.blockedBy && state.tasks.some((t) => t.phase === p.id && !complete(t)))
      ?.id || state.phases[0].id;
  document.title = state.name + ' · ' + studioTitle;
  document.querySelector('h1').textContent = state.name;
  $('projects').hidden = !state.projects?.length;
  if (state.projects)
    $('projects').innerHTML = state.projects
      .map(
        (p) =>
          `<option value="${p.id}" ${p.id === projectId ? 'selected' : ''}>${esc(p.name)}${p.running ? ' · active' : ''}</option>`,
      )
      .join('');
  if ($('pulse').open && state.tree) renderTeams(state.tree);
  $('team').innerHTML =
    `<summary>Workers & access · ${state.reviewers.length} automatic reviewers · ${state.studio?.['auto-approve'] ? 'clean edits available on rolling runs' : 'manual approval'}</summary>${team()}`;
  $('start').hidden = true;
  $('main').hidden = false;
  const { connected, tasks, settings, budget, run } = state;
  $('connect').innerHTML =
    `<span class="dot ${connected ? 'on' : ''}"></span>${connected ? 'Configured' : state.missingModels.length ? 'Rehearsal only' : 'Connect API'} · Settings`;
  const shown = list(),
    ready = shown.filter(canRun);
  if (!shown.some((t) => t.id === active)) active = shown[0]?.id;
  if (locked()) selected.clear();
  if (!run) {
    const available = new Set(ready.map((t) => t.id));
    selected = new Set([...selected].filter((id) => available.has(id)));
  }
  const resume = (state.resume || []).filter((id) => find(id)?.phase === phase && canRun(find(id)));
  $('live').innerHTML = run
    ? '<div class="inline hint"><progress max="' +
      run.total +
      '" value="' +
      run.finished +
      '"></progress>' +
      esc(run.stage) +
      ' · ' +
      run.finished +
      ' / ' +
      run.total +
      (run.etaMs ? ' · about ' + Math.ceil(run.etaMs / 1000) + 's left' : ' · estimating') +
      '</div>'
    : resume.length
      ? '<div class="inline hint">Interrupted run · ' +
        resume.length +
        ' unfinished <button data-do="resume">Select unfinished</button></div>'
      : '';
  const n = tasks.filter(complete).length;
  const tile = (symbol, label, value, sub) =>
    `<div class="tile"><div class="inline">${icon(symbol)}${label}</div><strong>${value}</strong>${sub}</div>`;
  $('metrics').innerHTML =
    tile(
      'tasks',
      'Resolved tasks',
      n + ' / ' + tasks.length,
      `<progress aria-label="Resolved" value="${n}" max="${tasks.length || 1}"></progress>`,
    ) +
    tile(
      'activity',
      'Workers',
      run
        ? run.trial
          ? 'Rehearsal'
          : run.stopping
            ? 'Stopping'
            : tasks.filter((t) => t.status === 'running').length + ' active'
        : 'Idle',
      `<small>${settings.parallel} in parallel · $${settings.cap} per run</small>`,
    ) +
    tile(
      'model',
      'Default model',
      state.profiles[0].placeholder ? 'Choose a model' : esc(state.model),
      '<small>' + esc(state.profiles[0].type) + '</small>',
    ) +
    tile(
      'budget',
      'Project allowance left',
      money(budget.left),
      `<small>${money(budget.used)} estimated · ${money(budget.held)} held${state.sharedLeft == null ? '' : ' · ' + money(state.sharedLeft) + ' shared left' + (state.poolMonthly ? ' · shared monthly limit ' + money(state.poolMonthly * 1e6) : '')}</small>`,
    );
  $('metrics').querySelectorAll('.tile strong')[2].classList.add('modelName');
  $('label').textContent = 'Project queue / ' + currentPhase().label;
  $('summary').textContent = run
    ? 'Source files stay unchanged until you approve a proposal.'
    : locked()
      ? 'Finish or skip tasks in ' + currentPhase().blockedBy + ' first.'
      : currentPhase().brief ||
        'Select tasks to rehearse or preview a run. Review every proposal before applying it.';
  const attention = state.tasks.filter((t) =>
    ['review', 'changes', 'failed', 'stopped'].includes(t.status),
  ).length;
  $('nextHint').textContent =
    budget.held && !run
      ? 'Check unsettled charges in Results before retrying.'
      : attention
        ? attention + (attention === 1 ? ' task needs' : ' tasks need') + ' your attention.'
        : run
          ? 'Follow progress under Live teams & spending.'
          : !tasks.length
            ? 'Start by adding a task.'
            : state.tasks.every(complete)
              ? 'Queue complete. Review the results.'
              : 'Start with Budget & go for a cost preview.';
  $('tabs').innerHTML = state.phases
    .map(
      (p) =>
        `<button class="${p.id === phase ? 'active' : ''}" data-do="tab" data-id="${esc(p.id)}" aria-pressed="${p.id === phase}">${icon('tasks')} ${esc(p.label)} <b>${tasks.filter((t) => t.phase === p.id).length}</b>${p.blockedBy ? icon('lock') : ''}</button>`,
    )
    .join('');
  $('notice').innerHTML = locked()
    ? '<div class="hint">You can plan this phase while earlier work is under review.</div>'
    : run?.trial
      ? '<div class="hint">Rehearsal checks files and simulates scheduling. No API calls or file edits.</div>'
      : '';
  const offset = Math.max(0, Math.floor(shown.findIndex((t) => t.id === active) / 80) * 80);
  if (state.schedule) {
    const s = state.schedule;
    $('notice').innerHTML +=
      '<div class="hint">Rolling queue · ' +
      esc(s.stage) +
      ' · ' +
      Object.entries(s.counts)
        .map(([k, n]) => n + ' ' + esc(states[k] || k))
        .join(' · ') +
      ' <button data-do="teamStatus">Team progress</button></div>';
  }
  const disabled = run || locked() ? 'disabled' : '';
  $('rows').innerHTML =
    `<div class="toolbar"><label><input id="all" type="checkbox" ${disabled} ${ready.length === 0 ? 'disabled' : ''}>Select all</label><button data-do="suggest" ${disabled} ${ready.some((t) => t.status === 'queued') ? '' : 'disabled'}>Suggest batch</button><button data-do="optimize" ${disabled}>Fit priorities</button><span class="grow"></span>${shown.filter((t) => t.status === 'review').length} to review</div>` +
    (shown.length > 80
      ? '<div class="toolbar"><button data-do="show" data-id="' +
        esc(shown[offset - 80]?.id || '') +
        '" ' +
        (offset ? '' : 'disabled') +
        '>Previous</button> ' +
        (offset + 1) +
        '–' +
        Math.min(offset + 80, shown.length) +
        ' of ' +
        shown.length +
        ' <button data-do="show" data-id="' +
        esc(shown[offset + 80]?.id || '') +
        '" ' +
        (shown[offset + 80] ? '' : 'disabled') +
        '>Next</button></div>'
      : '') +
    shown
      .slice(offset, offset + 80)
      .map(
        (t, i) => `<div class="row ${active === t.id ? 'current' : ''}">
  <input type="checkbox" data-task="${t.id}" aria-label="Select ${esc(t.title)}" ${selected.has(t.id) ? 'checked' : ''} ${disabled} ${canRun(t) ? '' : 'disabled'}>
  <button data-do="show" data-id="${t.id}" aria-pressed="${active === t.id}"><span class="num">${String(offset + i + 1).padStart(2, '0')}</span>
   <span class="grow">${esc(t.title)}<small>${esc(t.area)}${t.priority && t.priority !== 3 ? ' · Priority ' + t.priority : ''} · ${t.files.length} file${t.files.length === 1 ? '' : 's'}</small></span>${badge(t)}${icon('right')}</button></div>`,
      )
      .join('');
  controls();
  const task = find(active);
  $('detail').innerHTML = task
    ? `
 <div class="head"><span class="eyebrow">Task brief</span>${badge(task)}</div>
 <h2>${esc(task.title)}</h2><p>${esc(task.brief)}</p>
 <p>Worker · ${esc(task.route)} <button data-do="log">Decision log</button></p>
 ${task.feedback ? '<p>Revision note · ' + esc(task.feedback) + '</p>' : ''}
 ${task.after?.length ? '<p>After · ' + task.after.map((id) => esc(find(id).title)).join(', ') + '</p>' : ''}
 ${task.blockedBy.length ? '<div class="hint">Waiting for ' + task.blockedBy.map((id) => esc(find(id).title)).join(', ') + '</div>' : ''}
 ${task.acceptance?.length ? '<h3>Acceptance checks</h3><ul>' + task.acceptance.map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul>' : ''}
 <h3>Editable files</h3>${task.files.map((f) => `<div class="file">${esc(f)}</div>`).join('')}
 ${task.references?.length ? `<h3>Read-only context</h3>${task.references.map((f) => `<div class="file">${esc(f)}</div>`).join('')}` : ''}
 ${task.lastCost != null ? `<p>Last attempt · ${money(task.lastCost)} ${task.held ? 'held' : 'estimated'}</p>` : ''}
 ${task.note ? `<div class="${task.status === 'failed' ? 'problem' : 'hint'}">${esc(task.note)}</div>` : ''}
 <div class="buttons">
 ${canRun(task) ? (task.fused && !task.attempt ? '<button class="outline" data-do="unmerge">Restore separate tasks</button>' : '<button class="outline" data-do="edit">Edit task</button>') + '<button data-do="skip">Skip</button>' + (state.profiles.length > 1 && !locked() ? '<button data-do="benchmark">Compare models</button>' : '') : ''}
 ${['review', 'changes', 'accepted', 'applied'].includes(task.status) ? '<button class="primary" data-do="review">View proposal</button>' : ''}
 ${['skipped', 'accepted'].includes(task.status) ? '<button class="outline" data-do="reset">Return to queue</button>' : ''}
 ${task.status === 'applied' ? '<button class="outline" data-do="restore">Undo edits</button>' : ''}
 ${(canRun(task) || task.status === 'changes') && !task.fused && task.files.length > 1 && !task.held && !task.testFiles?.length ? '<button data-do="splitPreview">Split task</button>' : ''}
 ${task.status === 'applied' && state.git ? '<button class="outline" data-do="gitPreview">Prepare branch</button>' : ''}
 </div>`
    : '<p>Choose New task to add a brief and select editable files.</p>';
  document
    .querySelectorAll('[data-do="add"],[data-do="settings"],#detail button')
    .forEach((b) => (b.disabled = !!run));
  $('history').innerHTML =
    state.activity
      .map(
        (e) =>
          `<div><time>${new Date(e.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>${esc(e.event)}</div>`,
      )
      .join('') || '<div>No runs yet.</div>';
}
function controls() {
  const ready = list().filter(canRun);
  const n = ready.filter((t) => selected.has(t.id)).length;
  $('all').checked = !!n && n === ready.length;
  $('all').indeterminate = n > 0 && n < ready.length;
  const disabled = n === 0 || locked() ? 'disabled' : '';
  $('actions').innerHTML = state.run
    ? `<strong>${state.run.stage === 'Benchmark' ? 'Comparing ' + state.run.total + ' models' : (state.run.trial ? 'Rehearsing' : 'Running') + ' ' + state.run.ids.length + ' tasks' + (state.run.limit ? ' · up to ' + state.run.limit + ' active' : '')}</strong><div class="grow"></div>${state.run.rolling ? '<button data-do="pauseRolling" ' + (state.run.pausing ? 'disabled' : '') + '>' + (state.run.pausing ? 'Pausing…' : state.run.grouped ? 'Pause after group' : 'Pause after active tasks') + '</button>' : ''}<button data-do="stop" class="danger">Stop run</button>`
    : `<strong>${n} selected</strong><span class="grow"></span>${n >= 2 && n <= 4 ? '<button data-do="fusePreview">Combine tasks</button>' : ''}<button class="outline" data-do="trial" ${disabled}>Rehearse</button><button class="primary" data-do="plan" ${disabled}>${icon('play')} Review run</button>`;
  if (state.run || state.projects?.some((p) => p.running))
    $('actions').insertAdjacentHTML(
      'beforeend',
      '<button data-do="stopAll" class="danger" title="Cancel active work across all open projects and hosts. In-flight requests may still cost money.">Stop all projects</button>',
    );
}
function modal(title, body, wide = false) {
  dialog.classList.toggle('wide', wide);
  dialog.innerHTML = `<div class="head"><h2 id="dialogTitle">${esc(title)}</h2><button aria-label="Close" data-do="close">✕</button></div>
 ${body}<div class="problem" role="alert" id="issue" hidden></div>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
const preferences = {
  'skip-trial': 'Start with a full rolling preview instead of a trial',
  'auto-review': 'Add a review call when the project has no reviewers',
  'auto-approve': 'Preselect applying clean edits on rolling runs',
  'saved-keys': 'Allow CLI runs and health checks to use saved project keys',
};
function settings() {
  const { settings: s, budget: b } = state;
  modal(
    'Connections & limits',
    `
 <div class="providerStrip">OpenAI <span>Claude</span> <span>Jan</span> <span>OpenAI-compatible</span></div>
 ${
   state.keyStatus.length
     ? `
 <label class="stack">Project connection<select id="keyProfile">${state.keyStatus.map((s) => {
    const p = state.profiles.find((p) => p.name === s.name);
    return '<option value="' + esc(s.name) + '">' + esc(providerName(p) + ' · ' + p.model + ' (' + s.name + ')') + '</option>';
  }).join('')}</select></label>
 <p id="keyDetail" class="keyDetail"></p>
 <label class="stack">API key<input type="password" id="secret" autocomplete="off" spellcheck="false" maxlength="512" placeholder="Leave blank to keep the current key"></label>
 ${state.keyStorage ? '<label><input type="checkbox" id="rememberKey" checked> Save on this computer for this project</label><p>' + esc(state.keyStorage) + '. Saved keys take priority in this console. Uncheck for a temporary override.</p>' : '<p>Only this session can use the key.</p>'}
 <div class="buttons"><button data-do="forgetKey" id="forgetKey" hidden>Forget saved key</button><button data-do="disconnect" id="disconnect" hidden>Disconnect for this session</button></div>
 `
     : '<p>These profiles do not need a key.</p>'
 }
 <details class="setupHelp"><summary>Connect another provider</summary>
 <p>Only configured profiles appear above. Add a profile under <code>providers</code> in <code>swarm.config.json</code>, set its model ID and rates, then reopen Studio. Keep keys out of the project file.</p>
 <dl>
 <dt>OpenAI · Responses</dt><dd><code>openai</code> · OPENAI_API_KEY</dd>
 <dt>Claude · Anthropic Messages</dt><dd><code>anthropic</code> · ANTHROPIC_API_KEY</dd>
 <dt>Jan · local server</dt><dd><code>compatible</code> · 127.0.0.1:1337/v1 by default. For an unbilled loopback server without authentication, use <code>"keyEnv": null</code> and <code>"rates": [0, 0]</code>.</dd>
 <dt>OpenAI-compatible · Chat Completions</dt><dd><code>compatible</code> · SWARM_KEY_COMPATIBLE. Use <code>"baseEnv": "SWARM_URL_MODEL"</code> and set that variable to the API base URL. Remote endpoints require HTTPS.</dd>
 </dl></details>
 <div class="two"><label class="stack">Parallel workers<input type="number" step="1" min="1" id="parallel" value="${s.parallel}"></label>
 <label class="stack">Run limit ($)<input type="number" min="0.01" step="0.01" id="cap" value="${s.cap}"></label></div>
 <label class="stack">Monthly project allowance ($)<input type="number" min="0.01" step="0.01" id="monthly" value="${s.monthly}"></label>
 <p>${b.month} UTC · ${money(b.used)} estimated · ${money(b.held)} held. Set this allowance below your available credits to leave room for other API use. Unknown charges stay reserved through month end.</p>
 <div class="buttons"><button class="primary" data-do="saveSettings">Save settings</button></div>
 ${state.defaults ? `<details class="setupHelp"><summary>Studio-wide defaults · ${Object.values(state.defaults).filter(Boolean).length} enabled</summary>
 <p>All projects on this computer for this user, from the next launch. Review calls count toward the preview cost. Saving never starts work.</p>
 ${Object.entries(preferences).map(([flag,label]) => `<label class="preference"><input type="checkbox" id="${flag}" ${state.defaults[flag]?'checked':''}> ${label}</label>`).join('')}
 <button class="outline" data-do="saveDefaults">Save Studio defaults</button></details>` : ''}
 <details><summary>Review team, rates & file access</summary>${team()}</details>`,
  );
  if (state.defaults) {
    const sync = () => {
      const off = !$('auto-review').checked;
      if (off) $('auto-approve').checked = false;
      $('auto-approve').disabled = off;
    };
    $('auto-review').onchange = sync;
    sync();
  }
  if ($('keyProfile')) {
    const update = () => {
      const selected = state.keyStatus.find((k) => k.name === $('keyProfile').value);
      const p = state.profiles.find((p) => p.name === selected.name);
      $('secret').value = '';
      $('forgetKey').hidden = !selected.saved;
      $('disconnect').hidden = ['missing', 'unreadable'].includes(selected.source);
      $('keyDetail').textContent =
        p.keyEnv +
        ' · ' +
        (p.url || p.type) +
        ' · ' +
        (selected.source === 'unreadable'
          ? 'Cannot unlock saved key. Replace it or forget it.'
          : selected.source === 'missing'
            ? 'No key connected.'
            : 'Using ' + selected.source + ' key.') +
        (selected.saved ? ' Forgetting restores any environment key.' : '');
    };
    $('keyProfile').onchange = update;
    update();
  }
}
let recipes = [];
function editor(t) {
  editId = t?.id;
  modal(
    t?.id ? 'Edit task' : 'New task',
    `
 ${t ? '' : '<label class="stack">Start from a recipe<select id="recipe"><option value="">Custom</option>' + recipes.map((r, i) => '<option value="' + i + '">' + esc(r.title) + '</option>').join('') + '</select></label>'}
 <label class="stack">Task name<input id="title" maxlength="85" value="${esc(t?.title)}"></label>
<div class="two"> <label class="stack">Phase<select id="phase">${state.phases.map((p) => `<option value="${esc(p.id)}" ${(t?.phase || phase) === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></label> <label class="stack">Optional task limit ($)<input id="maxUSD" type="number" min="0.01" step="0.01" value="${t?.maxUSD ?? ''}"></label><label class="stack">Priority · 5 is highest<input id="priority" type="number" min="1" max="5" value="${t?.priority ?? 3}"></label></div>
 <label class="stack">Brief<textarea id="brief" maxlength="2400" placeholder="What should change, what must stay the same and how to verify it">${esc(t?.brief)}</textarea></label>
 <details><summary>Dependencies, checks and worker</summary>
 <label class="stack">Worker<select id="provider"><option value="">Project routing</option>${state.profiles.map((p) => '<option value="' + esc(p.name) + '" ' + (t?.provider === p.name ? 'selected' : '') + '>' + esc(p.name) + '</option>').join('')}</select></label>
 <label class="stack">Shared search goal · optional<input id="contextGroup" maxlength="160" value="${esc(t?.contextGroup)}" placeholder="Find component styles and keyboard handlers"></label><small>Use the same goal to share a search and approved summaries within this phase and worker profile. Leave blank for individual searches.</small>
 <label class="stack">Area<input id="taskArea" maxlength="80" list="knownAreas" value="${esc(t?.area || 'Custom')}"></label><datalist id="knownAreas">${[...new Set(state.tasks.map((a) => a.area))].map((a) => '<option value="' + esc(a) + '"></option>').join('')}</datalist>
 <label class="stack">Specialist<select id="specialist"><option value="">General</option>${Object.keys(
   state.specialists,
 )
   .map(
     (name) => '<option ' + (name === t?.specialist ? 'selected' : '') + '>' + esc(name) + '</option>',
   )
   .join('')}</select></label>
 <label><input type="checkbox" id="refine" ${t?.refine ? 'checked' : ''}> Refine criteria and test cases first · one extra request</label>
 <label class="stack">Require regression edits in these assigned test files · one per line<textarea id="testFiles" placeholder="src/feature.test.js">${esc(t?.testFiles?.join('\n'))}</textarea></label>
 <label class="stack">Acceptance checks · one per line<textarea id="criteria">${esc(t?.acceptance?.join('\n'))}</textarea></label>
 <div class="fileList">${state.tasks
   .filter((a) => a.id !== t?.id)
   .map(
     (a) =>
       '<label><input type="checkbox" name="after" value="' +
       esc(a.id) +
       '" ' +
       (t?.after?.includes(a.id) ? 'checked' : '') +
       '>After ' +
       esc(a.title) +
       '</label>',
   )
   .join('')}</div></details>
 <label class="stack">Editable source files · 1–6 files, up to 220 KB<input type="search" id="filter" placeholder="Filter filenames"></label>
 <div class="fileList">${[...new Set([...(t?.files || []), ...state.files])].map((file) => `<label><input type="checkbox" name="files" value="${esc(file)}" ${t?.files.includes(file) ? 'checked' : ''}>${esc(file)}</label>`).join('')}</div>
 <p>Workers can search approved references. Preview the index before starting. Keep credentials out of task briefs.</p>
 <div class="buttons"><button class="primary" data-do="save">Save task</button><button data-do="close">Cancel</button></div>`,
  );
}

async function change(action, data = {}) {
  const response = await send(action, data);
  dialog.close();
  draw(response.state);
}
const lastRead = new Map();
let displayedDigest;
async function act(action, id) {
  const task = find(active);
  switch (action) {
    case 'close':
      dialog.close();
      return;
    case 'inbox': {
      const reply = await send('completion', { since: lastRead.get(projectId) });
      lastRead.set(projectId, Date.parse(reply.result.digest.share.asOf));
      draw(reply.state);
      return showCompletion(reply.result);
    }
    case 'inspectItem': {
      const item = find(id);
      if (!item) return;
      dialog.close();
      active = id;
      phase = item.phase;
      draw(state);
      $('detail').scrollIntoView({ block: 'nearest' });
      return;
    }
    case 'knowledge':
      return knowledge();
    case 'editNote':
    case 'learn':
      return editNote(id, action === 'learn');
    case 'ignore':
    case 'useDecision':
      return knowledge(await send('ignore', { id, ignored: action === 'ignore' }));
    case 'deleteNote':
    case 'saveNote': {
      const reply = await send('remember', {
        id: id || undefined,
        remove: action === 'deleteNote',
        text: $('noteText').value,
        kind: $('noteKind').value,
        active: $('noteActive').checked,
        files: $('noteFiles')
          .value.split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        area: $('noteArea').value,
      });
      return knowledge(reply);
    }
    case 'gitPreview':
    case 'gitCommit': {
      const reply = await send(action, { id: active, token: confirmation?.branch });
      const p = reply.result;
      confirmation = { branch: p.token };
      modal(
        p.commit ? 'Local branch created' : 'Review local commit',
        '<p>' +
          esc(p.name) +
          ' · ' +
          esc((p.commit || p.head).slice(0, 12)) +
          '</p><p>' +
          p.files.map(esc).join('<br>') +
          '</p><p>Includes applied edits from this run. Your current branch and staging area stay unchanged. Nothing is pushed.</p><label class="stack">Pull request draft<textarea readonly>' +
          esc(p.draft) +
          '</textarea></label>' +
          (p.commit
            ? ''
            : '<button class="primary" data-do="gitCommit">Create branch & commit</button>'),
      );
      return;
    }
    case 'drafts': {
      const { result: rows } = await send('inbox');
      modal(
        'Assistant drafts',
        rows
          .map(
            ({ id, task: t }) =>
              '<div class="reviewFile"><strong>' +
              esc(t.title) +
              '</strong><pre>' +
              esc(JSON.stringify(t, null, 2)) +
              '</pre><button data-do="acceptDraft" data-id="' +
              id +
              '">Queue draft</button> <button data-do="dismissDraft" data-id="' +
              id +
              '">Dismiss</button></div>',
          )
          .join('') ||
          '<p>No pending drafts. Assistants can propose work with the optional MCP queue tools.</p>',
      );
      return;
    }
    case 'dismissDraft':
    case 'acceptDraft':
      return change('resolveDraft', { id, accept: action === 'acceptDraft' });
    case 'executive':
      return executive((await send('summary')).result);
    case 'combine':
      return pickChanges();
    case 'checkCombined':
      return checkChanges();
    case 'integrate':
      return change('integrate', confirmation);
    case 'selectWinner':
      return change('selectWinner', { id });
    case 'candidate': {
      const { result: p } = await send(action, { id });
      const stateWinner = (id) => dialog.querySelector('[data-winner="' + CSS.escape(id) + '"]');
      modal(
        'Compare edits',
        proposalView({ ...p, reports: [], history: [] }) +
          (stateWinner(id)
            ? '<p>Reuse this candidate in the next run. Checks and reviews still apply. Edit and save the task to clear the selection.</p><button data-do="selectWinner" data-id="' +
              esc(id) +
              '">Use as starting point</button>'
            : ''),
        true,
      );
      return;
    }
    case 'followup': {
      const [parent, i] = id.split(':');
      const { result: p } = await send('review', { id: parent });
      const source = find(parent),
        brief = p.checks[+i].replace(/^follow-up:\s*/i, '');
      editor({
        title: brief.slice(0, 80),
        brief,
        phase: source.phase,
        area: source.area,
        files: source.files,
        after: [parent],
        provider: source.provider,
      });
      return;
    }
    case 'rebasePreview': {
      const { result: p } = await send('rebase', { id: active });
      confirmation = { id: active, token: p.token };
      modal(
        'Rebase proposal',
        '<p>Recheck the exact edits against the latest files. Review the surrounding changes before you apply.</p>' +
          p.files.map(esc).join(', ') +
          '<p><button data-do="rebase">Rebase & verify</button></p>',
      );
      return;
    }
    case 'rebase':
      return change('rebase', confirmation);
    case 'teamStatus':
      return modal(
        'Team progress',
        state.schedule.teams
          .map(
            (t) =>
              '<p><strong>' +
              esc(t.area) +
              '</strong> · ' +
              t.total +
              ' tasks<br>' +
              t.active +
              ' active · ' +
              t.queued +
              ' queued · ' +
              t.review +
              ' in review · ' +
              t.done +
              ' resolved · ' +
              t.attention +
              ' need attention' +
              (t.limitUSD ? ' · ' + money(t.remainingUSD * 1e6) + ' left' : '') +
              '</p>',
          )
          .join(''),
      );
    case 'pauseRolling':
      return change('pauseRolling');
    case 'startRolling':
      return change('startRolling', { ...confirmation, editApproval: $('cleanEdits')?.checked ? confirmation.editApproval : undefined });
    case 'portfolio':
      return portfolio();
    case 'quick':
      return quickBudget((await send('insights')).result);
    case 'simulate': {
      const total = +$('overall').value,
        amounts = [total / 4, total / 2, total];
      const { result } = await send('simulate', { amounts });
      $('simulation').textContent =
        'With saved caps and available providers · ' +
        result
          .map((r) => money(r.budgetUSD * 1e6) + ' fits ' + r.ids.length + ' ready tasks')
          .join(' · ');
      return;
    }
    case 'canaryPlan':
    case 'quickPlan': {
      const monthly = +$('projectBudget').value,
        sample = $('pilot').checked,
        rolling = $('rolling').checked;
      const changed = await send('settings', {
        overall: +$('overall').value,
        monthly,
        task: +$('each').value,
        cap: Math.min(monthly, +$('batchBudget').value),
        parallel: +$('slots').value,
      });
      draw(changed.state);
      const canary = action === 'canaryPlan';
      if (canary || (rolling && !sample)) {
        const { result: p } = await send(canary ? 'canaryPreview' : 'rollingPreview');
        confirmation = { token: p.token, canary, editApproval:p.editApproval };
        const deferred = Object.entries(p.blocked)
          .map(([reason, count]) => count + ' · ' + esc(reason))
          .join('<br>');
        return modal(
          canary ? 'Review trial batch' : 'Review rolling queue',
          guardView(p) +
            disclosure(p) +
            '<h3>' +
            p.count +
            ' tasks · up to ' +
            p.workers +
            ' active · ' +
            money(p.reserveUSD * 1e6) +
            ' reserved</h3>' +
            (p.editApproval ? '<div class="hint"><label class="preference"><input type="checkbox" id="cleanEdits" checked> Authorize local changes for this queue</label>After a complete run, apply reviewed edits to the files below if all reviewers approve and required checks pass. Uncheck for manual review. No publishing.</div>' :
            '<p>Workers pick up the next approved task as they finish. Changes stay in review until you approve them.</p>') +
            (p.groups > 1 ? '<p>' + p.groups + ' groups will be checked separately.</p>' : '') +
            (deferred ? '<p>Left for later<br>' + deferred + '</p>' : '') +
            '<details><summary>Assignments and file access</summary><pre>' +
            esc(
              p.assignments
                .map(
                  (t) =>
                    t.title +
                    (t.seed ? ' · retained candidate' : '') +
                    ' · ' +
                    t.profile +
                    (t.reviewerIds?.length ? ' · Review by ' + t.reviewerIds.join(', ') : '') +
                    ' · ' +
                    money(t.reserveUSD * 1e6) +
                    ' · ' +
                    t.files.join(', '),
                )
                .join('\n'),
            ) +
            '</pre><p>Searchable files · ' +
            esc(p.searchable.join(', ')) +
            '</p></details>' +
            '<p>' +
            p.providers.map(profileLabel).join('<br>') +
            '</p>' +
            team() +
            '<div class="buttons">' +
            (p.count
              ? '<button class="primary" data-do="startRolling">' +
                (canary ? 'Start trial batch' : 'Start rolling run') +
                '</button>'
              : '') +
            '<button data-do="quick">Adjust budget</button><button data-do="close">Cancel</button></div>',
          true,
        );
      }
      const { result: p } = await send('optimize', { quick: true, sample });
      if (!p.jobs.length) {
        const why = p.blocked
          .map((b) => esc(find(b.id)?.title || b.id) + ' · ' + esc(b.reason))
          .join('<br>');
        return modal(
          'Budget saved',
          '<p>No ready tasks fit the current limits.</p><p>' +
            (why || 'Review pending work or add a task to the queue.') +
            '</p><button data-do="settings">Provider settings</button> <button data-do="quick">Adjust budget</button>',
        );
      }
      phase = p.phase;
      selected = new Set(p.jobs.map((j) => j.id));
      draw(changed.state);
      return act('plan', 'quick');
    }
    case 'settings':
      settings();
      return;
    case 'saveDefaults': {
      const flags = Object.keys(preferences).filter((f) => $(f).checked).join(',') || 'none';
      const reply = await send('studioDefaults', {flags});
      draw(reply.state);
      $('issue').hidden = true;
      const button = dialog.querySelector('[data-do="saveDefaults"]');
      button.closest('details').querySelector('summary').textContent = 'Studio-wide defaults · saved for next launch';
      return;
    }
    case 'saveSettings': {
      const key = $('secret')?.value.trim(),
        profile = $('keyProfile')?.value,
        persist = $('rememberKey')?.checked === true;
      const reply = await send('settings', {
        parallel: +$('parallel').value,
        cap: +$('cap').value,
        monthly: +$('monthly').value,
      });
      draw(reply.state);
      if (key) {
        await change('connect', { profile, key, persist });
        notify(persist ? 'Key saved for this project.' : 'Key connected for this session.');
      }
      dialog.close();
      return;
    }
    case 'forgetKey':
    case 'disconnect':
      await change('connect', {
        profile: $('keyProfile').value,
        key: '',
        persist: action === 'forgetKey',
      });
      notify(action === 'forgetKey' ? 'Saved key removed.' : 'Disconnected for this session.');
      return;
    case 'add':
      recipes = (await send('recipes')).result;
      editor();
      return;
    case 'edit':
      editor(task);
      return;
    case 'save': {
      const files = Array.from(dialog.querySelectorAll('input[name=files]:checked'), (c) => c.value);
      const data = {
        title: $('title').value,
        brief: $('brief').value,
        phase: $('phase').value,
        id: editId,
        provider: $('provider').value,
        contextGroup: $('contextGroup').value.trim(),
        priority: +$('priority').value,
        maxUSD: $('maxUSD').value ? +$('maxUSD').value : null,
        area: $('taskArea').value,
        specialist: $('specialist').value,
        refine: $('refine').checked,
        testFiles: $('testFiles')
          .value.split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        acceptance: $('criteria')
          .value.split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
        after: Array.from(dialog.querySelectorAll('input[name=after]:checked'), (c) => c.value),
        files,
      };
      const { state: next } = await send('save', data);
      phase = data.phase;
      selected.clear();
      active = editId || next.tasks.at(-1).id;
      dialog.close();
      draw(next);
      return;
    }
    case 'tab':
      if (id !== phase) {
        phase = id;
        selected.clear();
        draw(state);
      }
      return;
    case 'show':
      active = id;
      draw(state);
      if (innerWidth <= 800) $('detail').scrollIntoView({ block: 'start' });
      else document.querySelector('[data-id="' + id + '"]').focus({ preventScroll: true });
      return;
    case 'skip':
    case 'reset':
      await change(action, {
        id: active,
        feedback: $('revisionNote')?.value,
        answer: $('teamAnswer')?.value,
        vote: $('vote')?.value,
      });
      return;
    case 'stopAll':
      await change('stopAll');
      break;
    case 'stop':
      await change('stop');
      return;
    case 'restore': {
      const group = (await send('checkpoint', { id: active })).result;
      confirmation = { ids: group, id: active };
      modal(
        'Restore original files?',
        `<p>${esc(task.batch?.ids.length > 1 ? 'All ' + task.batch.ids.length + ' tasks in this batch' : task.title)} will return to the queue. If anything has changed since approval, the restore will stop.</p>
    <div class="buttons"><button class="danger" data-do="undo">Restore files</button><button data-do="close">Cancel</button></div>`,
      );
      if (group.length > (task.batch?.ids.length || 1))
        dialog
          .querySelector('.buttons')
          .insertAdjacentHTML(
            'beforebegin',
            '<details><summary>Restore all applied work from this run</summary><p>' +
              group.map((k) => esc(find(k).title)).join(' · ') +
              '</p><button class="danger" data-do="restoreRun">Restore all ' +
              group.length +
              ' tasks</button></details>',
          );
      return;
    }
    case 'restoreRun':
      await change(action, confirmation);
      return;
    case 'undo':
      await change('undo', { id: active });
      return;
    case 'fusePreview': {
      const ids = list()
          .filter((t) => selected.has(t.id) && canRun(t))
          .map((t) => t.id),
        { result: r } = await send('fuse', { ids });
      confirmation = { ids, token: r.token };
      modal(
        'Combine tasks',
        '<p>One assignment · ' +
          money(r.previous) +
          ' → ' +
          money(r.amount) +
          ' reserved at run time</p><p>' +
          r.files.map(esc).join(' · ') +
          '</p><pre>' +
          esc(r.brief) +
          '</pre>' +
          r.acceptance.map((a) => '<p>' + esc(a) + '</p>').join('') +
          '<p>Restore the original tasks before the first attempt. You’ll preview the run separately.</p><button class="primary" data-do="fuse">Queue combined task</button>',
      );
      return;
    }
    case 'fuse':
    case 'unmerge': {
      const data = action === 'fuse' ? confirmation : { id: active };
      const reply = await send(action, data);
      selected.clear();
      active = data.ids?.[0] ?? data.id;
      dialog.close();
      draw(reply.state);
      return;
    }
    case 'splitPreview': {
      const { result } = await send('splitPreview', { id: active });
      confirmation = { split: result.token };
      modal(
        'Split task',
        '<p>Replace this task with smaller assignments. Existing dependents will wait for every part. Each new assignment needs a run preview.</p>' +
          result.tasks
            .map(
              (t) =>
                '<div class="reviewFile"><strong>' +
                esc(t.title) +
                '</strong><p>' +
                t.files.map(esc).join(', ') +
                '</p></div>',
            )
            .join('') +
          '<button class="primary" data-do="split">Queue separate tasks</button>',
      );
      return;
    }
    case 'split': {
      const reply = await send('split', { id: active, token: confirmation.split });
      selected.clear();
      dialog.close();
      draw(reply.state);
      return;
    }
    case 'architecture': {
      const r = (await send(action)).result;
      $('architecture').innerHTML =
        '<p>' +
        r.files +
        ' indexed files · ' +
        r.tests +
        ' test files</p>' +
        [
          ['Folders', r.folders],
          ['Possible entry files', r.entryCandidates],
          ['Most imported', r.shared],
        ]
          .map(
            ([title, rows]) =>
              '<strong>' +
              title +
              '</strong><p>' +
              rows.map(([f, n]) => esc(f) + ' (' + n + ')').join(' · ') +
              '</p>',
          )
          .join('');
      return;
    }
    case 'cleanup': {
      const days = +$('retentionDays').value;
      const { result } = await send(action, { days });
      confirmation = { days, approval: result.approval };
      $('cleanup').innerHTML =
        '<p>' +
        esc(
          Object.entries(result.counts)
            .map(([k, n]) => n + ' ' + k)
            .join(', ') || 'Nothing eligible',
        ) +
        ' · ' +
        result.bytes +
        ' bytes</p>' +
        (Object.keys(result.counts).length
          ? '<button class="danger" data-do="removeOld">Delete previewed files older than ' +
            days +
            ' days</button>'
          : '');
      return;
    }
    case 'removeOld': {
      if (!confirmation?.approval || confirmation.days !== +$('retentionDays').value)
        throw Error('Preview cleanup again.');
      await change('cleanup', confirmation);
      notify('Removed the previewed files.');
      return;
    }
    case 'forecast': {
      const r = (await send('forecast')).result;
      $('forecast').innerHTML =
        '<p>' +
        r.fit +
        ' of ' +
        r.queued +
        ' queued tasks fit the remaining ' +
        money(r.available) +
        '. Estimated reservations total ' +
        money(r.reserved) +
        ' for tasks with valid scopes.</p><small>Assumes separate runs at current rates. Dependencies and future inputs can change this.</small>' +
        (r.matched
          ? '<p>Projected completion spend · ' +
            money(r.projected) +
            ' · ' +
            r.matched +
            ' tasks based on recent outcomes. Other tasks and final reviews use full reservations.</p>'
          : '<p>Awaiting three comparable completed tasks for historical estimates.</p>') +
        conflictView(r.conflicts) +
        r.issues.map((i) => '<p>' + esc(i.id) + ' · ' + esc(i.reason) + '</p>').join('') +
        duplicateView(r.duplicates);
      return;
    }
    case 'benchmark': {
      modal(
        'Compare models',
        '<p>Choose 2–6 profiles for the same editing prompt. This uses the assigned files and acceptance criteria. Search, fallback, review and applying edits are disabled.</p>' +
          state.profiles
            .map(
              (p) =>
                '<p><label><input type="checkbox" name="compare" value="' +
                esc(p.name) +
                '"> ' +
                profileLabel(p) +
                '</label></p>',
            )
            .join('') +
          '<button class="primary" data-do="comparePlan">Preview costs</button>',
      );
      return;
    }
    case 'comparePlan': {
      const names = Array.from(dialog.querySelectorAll('[name=compare]:checked'), (c) => c.value);
      const { result: r } = await send('comparePreview', { names, id: active });
      confirmation = { names, id: active, token: r.token };
      modal(
        'Confirm model comparison',
        guardView(r) +
          disclosure(r) +
          '<p>Each selected profile receives ' +
          r.files.map(esc).join(', ') +
          '. See Results for cost, time and check outcomes.</p><details><summary>Preview outgoing context</summary><pre>' +
          esc(JSON.stringify(r.preview, null, 2)) +
          '</pre></details>' +
          r.jobs
            .map(
              (j) =>
                '<p>' +
                esc(j.profile) +
                ' · ' +
                esc(j.model) +
                ' · ' +
                money(j.amount) +
                (j.ready ? '' : ' · Setup required') +
                '</p>',
            )
            .join('') +
          (state.verification
            ? '<p>Trusted scripts will run with your user permissions · ' +
              state.verification.map(esc).join(' · ') +
              '</p>'
            : '') +
          '<p>Reservation · ' +
          money(r.amount) +
          '</p>' +
          (r.ready
            ? '<button class="primary" data-do="compare">Start comparison</button>'
            : '<p>Check model setup and spending limits.</p>'),
      );
      return;
    }
    case 'compare':
      await change(action, confirmation);
      return;
    case 'stats': {
      const reply = await send('results');
      draw(reply.state);
      results(reply.result);
      return;
    }
    case 'log':
      decisionLog((await send('log', { id: active })).result, task);
      return;
    case 'context': {
      const box = $('ctx-' + id);
      if (box.childElementCount) {
        box.replaceChildren();
        return;
      }
      const { result } = await send('context', { id });
      box.innerHTML =
        '<p>Initial request data. Search results and model replies depend on the run. Reviewers receive the full assigned files and proposed changes.</p><pre>' +
        esc(JSON.stringify(result, null, 2)) +
        '</pre>';
      return;
    }
    case 'health': {
      const r = (await send('health')).result;
      $('diagnostics').innerHTML =
        '<p>' +
        r.indexed +
        ' indexed · ' +
        r.excluded +
        ' excluded · local checks only</p>' +
        (r.issues.map((i) => '<p>' + esc(i.kind) + ' · ' + esc(i.detail) + '</p>').join('') ||
          '<p>No issues detected.</p>');
      return;
    }
    case 'exportDigest':
    case 'exportCompletion':
    case 'export': {
      const report =
        action === 'exportDigest'
          ? displayedDigest
          : (await send(action === 'export' ? 'report' : 'completion')).result;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
      );
      a.download =
        action === 'exportDigest'
          ? 'swarm-summary.json'
          : (action === 'export' ? 'swarm-report-' : 'swarm-completion-') +
            state.projectId +
            '-' +
            state.revision +
            '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      return;
    }
    case 'billing': {
      const { result } = await send('billing', { records: $('records').value });
      $('billingStatus').textContent = result
        .map(
          (r) =>
            r.receipt +
            ' · ' +
            r.status +
            ' · $' +
            r.charge +
            (r.estimated ? ' estimated' : '') +
            ' (recorded $' +
            r.recordedUSD +
            ')',
        )
        .join('\n');
      for (const r of result) {
        const box = $('settle-' + r.attempt);
        if (!box || r.status !== 'confirm') continue;
        box.querySelector('[name=charge]').value = r.charge;
        box.querySelector('[name=receipt]').value = r.receipt;
        box.querySelector('[type=checkbox]').checked = false;
        box.open = true;
      }
      return;
    }
    case 'receipt': {
      const box = $('settle-' + id);
      const { result } = await send('receipt', {
        attempt: id,
        usage: box.querySelector('[name=usage]').value,
      });
      box.querySelector('[name=charge]').value = result;
      box.querySelector('[type=checkbox]').checked = false;
      return;
    }
    case 'settle': {
      const box = $('settle-' + id);
      await change('reconcile', {
        attempt: id,
        charge: box.querySelector('[name=charge]').value,
        receipt: box.querySelector('[name=receipt]').value,
        confirmed: box.querySelector('[type=checkbox]').checked,
      });
      return;
    }
    case 'reruns': {
      const r = (await send('reruns')).result;
      $('rerunList').innerHTML =
        r
          .map(
            (c) =>
              '<p>' +
              esc(find(c.id).title) +
              ' · ' +
              esc(c.reason) +
              ' <button data-do="' +
              (c.followup ? 'followup' : 'choose') +
              '" data-id="' +
              esc(c.id) +
              '">' +
              (c.followup ? 'Queue recheck' : 'Select retry') +
              '</button></p>',
          )
          .join('') || '<p>No retries or changed inputs found.</p>';
      return;
    }
    case 'choose':
    case 'followup': {
      const reply = action === 'followup' ? await send('followup', { id }) : null;
      active = reply?.result || id;
      const next = reply?.state || state;
      phase = next.tasks.find((t) => t.id === active).phase;
      selected = new Set([active]);
      dialog.close();
      draw(next);
      return;
    }
    case 'pair': {
      const box = $('pair-' + id);
      if (box.childElementCount) {
        box.replaceChildren();
        return;
      }
      const { result } = await send('pair', { id });
      for (const side of ['before', 'after']) {
        const label = document.createElement('p'),
          img = new Image();
        label.textContent = side === 'before' ? 'Before' : 'Proposed';
        img.alt = label.textContent;
        img.className = 'capture';
        img.src = 'data:image/png;base64,' + result[side];
        box.append(label, img);
      }
      await compareCaptures(box);
      return;
    }
    case 'graph':
      workflow();
      return;
    case 'go':
      dialog.close();
      active = id;
      phase = find(id).phase;
      selected.clear();
      draw(state);
      return;
    case 'inspect':
      $('explain').textContent =
        state.reviewers.find((r) => r.id === id)?.brief ||
        {
          '@escalate':
            'Checks low confidence or conflicting reviews. Earlier vetoes still block approval.',
          '@human': 'Only you can apply edits.',
          '@worker': 'Tasks use the assigned worker or the project routing rules.',
          '@final': 'Checks the combined edits before approval.',
        }[id];
      return;
    case 'resume':
      selected = new Set(state.resume.filter((key) => find(key)?.phase === phase && canRun(find(key))));
      draw(state);
      return;
    case 'optimize':
    case 'suggest': {
      const { result } = await send(action);
      const choices = result.jobs.filter((j) => find(j.id)?.phase === phase);
      if (!choices.length)
        return notify(
          result.blocked.length
            ? 'No queued tasks fit. Check the budget, shared files and source scopes.'
            : 'No fresh tasks here. Select retries individually.',
        );
      selected = new Set(choices.map((j) => j.id));
      active = choices[0].id;
      draw(state);
      notify(
        'Selected ' +
          choices.length +
          ' queued tasks · ' +
          money(result.amount) +
          ' estimated reservation. Review before starting.',
      );
      return;
    }
    case 'trial':
    case 'plan': {
      const ids = list()
          .filter((t) => selected.has(t.id))
          .map((t) => t.id),
        trial = action === 'trial';
      const { result: p } = await send('preview', { ids, trial });
      confirmation = { ids, trial, token: p.token };
      modal(
        trial ? 'Rehearse the queue' : 'Review API run',
        `
    ${disclosure(p)}<p>${ids.length} tasks · up to ${p.allocation.workers} workers · ${state.reviewers.length} configured reviewers</p>
    ${p.allocation.reasons.length ? '<p>Concurrency reduced · ' + p.allocation.reasons.map(esc).join(' · ') + '</p>' : ''}
    ${state.record ? '<div class="hint">Local recording is enabled. Model replies may include code.</div>' : ''}
    ${state.cooldowns?.length ? '<p>Temporarily paused · ' + state.cooldowns.map(esc).join(', ') + '</p>' : ''}
    ${p.backlogBlocked ? '<p>Review existing proposals first or choose fewer tasks.</p>' : ''}${trial ? '' : guardView(p)}${conflictView(p.conflicts)}
    ${state.autoSplit ? '<p>Stalled individual tasks may be split and queued for a new preview.</p>' : ''}
    ${duplicateView(p.duplicates)}
    ${id === 'quick' ? '<p>' + p.jobs.map((j) => esc(find(j.id).title) + ' · ' + esc(j.profile) + ' · ' + money(j.amount)).join('<br>') + '</p><details><summary>Files, context and review details</summary>' : ''}
    ${p.jobs
      .map(
        (
          j,
        ) => `<div class="reviewFile"><div class="head"><h3>${esc(find(j.id).title)}</h3><strong>${trial ? '$0' : money(j.amount)}</strong></div><p>${esc(j.profile) + (j.routeReason ? ' · ' + esc(j.routeReason) : '') + ' · ' + esc(find(j.id).files.join(' · ')) + (j.saved ? ' · ' + Math.round(j.saved / 1024) + ' KiB saved' : '') + (j.revisionUSD ? ' · ' + money(j.revisionUSD * 1e6) + ' retry reserve' : '')}</p>
     <p>${esc([j.reviewerIds?.length ? 'Review by ' + j.reviewerIds.join(', ') : '', j.seed ? 'Retained comparison · recheck edits' : j.route, j.specialist, j.refine ? 'Planning pass' : '', j.testFiles?.length ? 'Regression tests · ' + j.testFiles.join(', ') : ''].filter(Boolean).join(' · '))}</p>
     ${j.lessons?.length ? '<details><summary>Notes included · ' + j.lessons.length + '</summary>' + j.lessons.map((n) => '<p>' + esc(n.text) + '</p>').join('') + '</details>' : ''}
     ${j.contextGroup ? '<p>Shared search · ' + esc(j.contextGroup) + '</p>' : ''}
     ${j.difficulty ? '<small>Estimated difficulty ' + j.difficulty.score + '/5 · suggested ' + esc(j.difficulty.profile) + ' with ' + j.difficulty.effort + ' effort' + (j.difficulty.factors.length ? ' · ' + j.difficulty.factors.map(esc).join(', ') : '') + '. Advisory only.</small>' : ''}
     ${impactView(j.impact)}
     ${j.reviewLead ? '<p>Area specialist · ' + esc(j.reviewLead) + '</p>' : ''}
     ${j.gaps?.length ? '<p>Consider adding · ' + j.gaps.map(esc).join(' · ') + '</p>' : ''}
 ${j.tests?.length ? '<p>Related tests · ' + j.tests.map(esc).join(' · ') + ' (discovery only)</p>' : ''}
 ${j.hard ? '<p>Additional review for high difficulty</p>' : ''}
     ${j.feedback ? '<p>Revision note · ' + esc(j.feedback) + '</p>' : ''}
     <button data-do="context" data-id="${j.id}">Preview outgoing context</button><div id="ctx-${j.id}"></div>
     ${j.prior?.length ? '<details><summary>Approved findings from related tasks</summary>' + j.prior.map(([id, summary]) => '<p>' + esc(id) + ' · ' + esc(summary) + '</p>').join('') + '</details>' : ''}
    ${j.sample.length ? `<details><summary>Sample search results (${j.sample.length})</summary><p>${j.sample.map((r) => esc(r.file) + ' · line ' + r.line).join('<br>')}</p></details>` : ''}</div>`,
      )
      .join('')}
    ${id === 'quick' ? '</details>' : ''}
    <p>Index reused · ${p.cache.reused} of ${p.cache.indexed} files${p.cache.shared ? ' · ' + p.cache.shared + ' shared outlines' : ''} · ${Math.round(p.cache.reusedBytes / 1024)} KiB</p>
    ${state.finalReviewer ? '<p>Combined review · ' + money(p.final) + '</p>' : ''}
    ${!trial && state.verification && !state.checkImage ? '<div class="hint">Trusted scripts will execute locally on proposed changes. Worktrees isolate files only. Starting approves these checks for this batch.</div>' : ''}
    <details><summary>Searchable source files (${p.searchable.length})</summary><p>${p.searchable.map(esc).join(' · ')}</p></details>
    ${
      trial
        ? '<div class="hint">Checks file scopes, simulates the worker queue and restores the original statuses. No API calls or source changes.</div>'
        : `<div class="hint">Estimated reservation · ${money(p.amount)} of $${state.settings.cap} run limit</div>
    ${team()}<p>Workers receive assigned files or their selected excerpts, plus the approved summaries shown above. When there are other searchable files, a planning request uses a shortlist of names and symbols to find excerpts across the full index. Each reviewer adds one request. Only the listed task files can change after approval. Stopping may still incur charges.</p>
    <p>Reviewers receive the original task sources, proposed changes and upstream findings. Estimates use your configured rates. Review your provider balance before starting.</p>
    ${!p.enough ? '<div class="problem">Select fewer tasks or adjust limits. ' + (p.teamBlocked ? 'Team budget exceeded. ' : '') + (p.overCap?.length ? 'Task limit exceeded for ' + p.overCap.map(esc).join(', ') : '') + '</div>' : ''}
    ${p.missingKeys.length ? '<p>Configure the missing provider keys before launch.</p>' : ''}`
    }
    <div class="buttons"><button class="primary" data-do="start" ${trial || (p.enough && !p.missingKeys.length && !p.missingModels.length) ? '' : 'disabled'}>${trial ? 'Start rehearsal' : 'Start API run'}</button>
    ${!trial && (p.missingModels.length || p.missingKeys.length || !p.enough) ? '<button class="outline" data-do="settings">Settings</button>' : ''}<button data-do="close">Cancel</button></div>`,
      );
      return;
    }
    case 'start':
      await change('start', confirmation);
      return;
    case 'review': {
      const ids = task.batch?.passed ? task.batch.ids : [active];
      const reviews = await Promise.all(
        ids.map(async (id) => ({ task: find(id), proposal: (await send('review', { id })).result })),
      );
      const group = ids.length > 1;
      modal(
        group ? 'Reviewed batch' : task.title,
        '<p>Review proposed code and local checks before approving. Suggested checks still need independent confirmation.</p>' +
          reviews
            .map(
              (r) =>
                (group ? '<h2>' + esc(r.task.title) + '</h2>' : '') +
                (r.task.recheckedReferences?.length
                  ? '<p class="hint">Search context changed after model review. Local checks passed. Inspect these references before applying · ' +
                    r.task.recheckedReferences.map(esc).join(', ') +
                    '</p>'
                  : '') +
                proposalView(r.proposal, r.task.id),
            )
            .join('') +
          (['review', 'changes'].includes(task.status)
            ? answerMenu(reviews.find((r) => r.task.id === active)?.proposal) +
              '<details><summary>Revision feedback</summary><label class="stack">Sent on the next attempt if you requeue' +
              (group ? ' the whole batch' : '') +
              '<textarea id="revisionNote" maxlength="800" placeholder="What should change? Keep private details out."></textarea></label><label>Your assessment <select id="vote"><option value="">No rating</option><option value="changes">Needs changes</option><option value="approve">Looks correct</option></select></label></details>'
            : '') +
          (task.status === 'changes'
            ? '<button data-do="reset" class="outline">Requeue for revision</button>'
            : '') +
          (task.status === 'review'
            ? '<div class="buttons"><button data-do="revalidate">Recheck locally</button>' +
              (!group && !state.reviewers.length && !state.finalReviewer
                ? '<button data-do="rebasePreview">Rebase edits</button>'
                : '') +
              '<button class="primary" data-do="apply" ' +
              (task.recheckPending ? 'disabled' : '') +
              '>' +
              (group
                ? 'Approve entire batch'
                : reviews[0].proposal.edits.length
                  ? 'Approve & apply locally'
                  : 'Accept review') +
              '</button><button class="danger" data-do="reset">' +
              (group ? 'Reject entire batch' : 'Reject & requeue') +
              '</button></div>'
            : ''),
        true,
      );
      return;
    }
    case 'rateFinding': {
      const [attempt, round, position, rating] = id.split(':');
      const reply = await send(action, { attempt, round: +round, position: +position, rating });
      draw(reply.state);
      const el = $('rating-' + [attempt, round, position].join('-'));
      if (el) el.textContent = rating === 'clear' ? 'Unrated' : rating;
      return;
    }
    case 'revalidate':
      await change(action, { id: active });
      notify('Local checks passed. Review the proposal again before applying.');
      return;
    case 'apply':
      await change('apply', { id: active });
      notify('Approved locally. Run project checks before deployment.');
      return;
  }
}
dialog.addEventListener('close', () => {
  dialog.replaceChildren();
  confirmation = null;
});
document.addEventListener('click', async (event) => {
  const b = event.target.closest('[data-do]');
  if (!b || busy || !state) return;
  busy = true;
  try {
    await act(b.dataset.do, b.dataset.id);
  } catch (error) {
    notify(error.message);
  } finally {
    busy = false;
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'recipe' && el.value !== '') {
    const r = recipes[+el.value];
    if ($('brief').value || $('criteria').value)
      return notify('Clear the brief and checks before switching recipes.');
    $('brief').value = r.brief;
    $('criteria').value = r.acceptance.join('\n');
    if (!$('title').value) $('title').value = r.title;
    return;
  }
  if (el.id === 'projects') {
    location.assign('/?project=' + encodeURIComponent(el.value));
    return;
  }
  if (el.id === 'all') {
    selected = el.checked
      ? new Set(
          list()
            .filter(canRun)
            .map((t) => t.id),
        )
      : new Set();
    draw(state);
    return;
  }
  if (el.dataset.task) {
    if (el.checked) selected.add(el.dataset.task);
    else selected.delete(el.dataset.task);
    controls();
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'filter')
    for (const label of dialog.querySelectorAll('.fileList label')) {
      label.hidden = !label.textContent.toLowerCase().includes(e.target.value.toLowerCase());
    }
});
async function refresh() {
  try {
    if (!busy && !dialog.open) {
      const next = await send('state');
      if (!busy && !dialog.open) {
        if (next.unchanged && $('main').hidden) {
          $('main').hidden = false;
          $('start').hidden = true;
        }

        draw(next);
      }
    }
  } catch (error) {
    $('start').hidden = false;
    $('start').textContent = error.message + '  Start Swarm Studio and use the printed link.';
    $('main').hidden = true;
  } finally {
    setTimeout(refresh, state?.run ? 600 : 3500);
  }
}
refresh();

// Render only on request. One column per dependency level, with selectable nodes.
function graph(nodes, action) {
  const byId = new Map(nodes.map((n) => [n.id, n])),
    levels = new Map(),
    rows = [];
  function depth(n) {
    if (!levels.has(n.id))
      levels.set(n.id, Math.max(0, ...(n.after || []).map((id) => 1 + depth(byId.get(id)))));
    return levels.get(n.id);
  }
  for (const n of nodes) {
    const d = depth(n);
    n.x = d * 224 + 3;
    n.y = (rows[d] || 0) * 70 + 3;
    rows[d] = (rows[d] || 0) + 1;
  }
  const width = rows.length * 224,
    height = Math.max(1, ...rows) * 70;
  const edges = nodes
    .flatMap((n) =>
      (n.after || []).map((id) => {
        const p = byId.get(id);
        return (
          '<path d="M' +
          (p.x + 191) +
          ' ' +
          (p.y + 27) +
          ' C' +
          (p.x + 210) +
          ' ' +
          (p.y + 27) +
          ' ' +
          (n.x - 20) +
          ' ' +
          (n.y + 27) +
          ' ' +
          n.x +
          ' ' +
          (n.y + 27) +
          '"/>'
        );
      }),
    )
    .join('');
  return (
    '<div class="mapScroll"><svg width="' +
    width +
    '" height="' +
    height +
    '" class="map">' +
    edges +
    nodes
      .map(
        (n) =>
          '<g data-do="' +
          action +
          '" data-id="' +
          esc(n.id) +
          '" transform="translate(' +
          n.x +
          ' ' +
          n.y +
          ')" tabindex="0" role="button" aria-label="' +
          esc(n.name) +
          '"><title>' +
          esc(n.name) +
          '</title><rect width="191" height="54" rx="8"/><text x="12" y="21">' +
          esc(n.name.length > 24 ? n.name.slice(0, 23) + '…' : n.name) +
          '</text><text class="meta" x="12" y="40">' +
          esc(n.detail.slice(0, 26)) +
          '</text></g>',
      )
      .join('') +
    '</svg></div>'
  );
}
document.addEventListener('keydown', (e) => {
  if (e.target.matches('.map g') && ['Enter', ' '].includes(e.key)) {
    e.preventDefault();
    e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }
});
function workflow() {
  const reviewers = state.reviewers.map((r) => ({
    id: r.id,
    name: r.id,
    detail: r.profile.name,
    after: r.after.length ? r.after : ['@worker'],
  }));
  if (state.escalation)
    reviewers.push({
      id: '@escalate',
      name: 'If uncertain',
      detail: state.escalation,
      after: reviewers.map((r) => r.id),
    });
  const ends = reviewers.filter((r) => !reviewers.some((n) => n.after.includes(r.id))).map((n) => n.id);
  const teamNodes = [
    {
      id: '@worker',
      name: 'Worker',
      detail: state.profiles[0].placeholder ? 'Rehearsal only' : state.model,
    },
    ...reviewers,
  ];
  if (state.finalReviewer)
    teamNodes.push({
      id: '@final',
      name: 'Combined review',
      detail: state.finalReviewer,
      after: ends.length ? ends : ['@worker'],
    });
  teamNodes.push({
    id: '@human',
    name: 'You',
    detail: 'Final approval',
    after: state.finalReviewer ? ['@final'] : ends.length ? ends : ['@worker'],
  });
  modal(
    'Workflow',
    '<p>Choose a task to inspect it. Lines connect prerequisites to the work they unlock. Phases run in order.</p>' +
      '<h3>Tasks</h3>' +
      graph(
        state.tasks.map((t) => ({
          id: t.id,
          name: t.title,
          detail: state.phases.find((p) => p.id === t.phase).label + ' · ' + states[t.status],
          after: t.after || [],
        })),
        'go',
      ) +
      '<h3>Review team</h3>' +
      graph(teamNodes, 'inspect') +
      '<p id="explain">Choose a review step for details.</p>',
    true,
  );
}
function duplicateView(pairs) {
  return pairs.length
    ? '<div class="hint">Possible duplicates · ' +
        pairs.map((pair) => pair.map((id) => esc(find(id)?.title || id)).join(' / ')).join(' · ') +
        '</div>'
    : '';
}
function conflictView(rows) {
  return rows?.length
    ? '<details class="hint" open><summary>Possible conflicts · ' +
        rows.length +
        '</summary>' +
        rows
          .map(
            (c) =>
              '<p>' + c.ids.map(esc).join(' ↔ ') + ' · ' + esc(c.kind) + ' · ' + esc(c.file) + '</p>',
          )
          .join('') +
        '<small>Consider separate runs or a combined check.</small></details>'
    : '';
}
function runComparison(runs) {
  if (!runs?.length) return '';
  return (
    '<details><summary>Compare recent runs</summary><small>Newest first. Applied and blocked counts reflect local decisions. Time covers recorded attempts. Holds are separate.</small><div class="mapScroll"><table class="results"><thead><tr>' +
    [
      'Run',
      'Applied',
      'Blocked',
      'Checks failed',
      'Spend',
      'Held',
      'Input tokens',
      'Output tokens',
      'Time',
    ]
      .map((h) => '<th>' + h + '</th>')
      .join('') +
    '</tr></thead><tbody>' +
    runs
      .map(
        (r) =>
          '<tr><th>' +
          esc(new Date(r.start).toLocaleString()) +
          ' · ' +
          esc(r.id.slice(0, 6)) +
          '</th>' +
          [
            r.applied + '/' + r.tasks,
            r.blocked,
            r.failedChecks + '/' + r.checks,
            money(r.amount),
            money(r.held),
            r.input,
            r.output,
            (r.elapsed / 1000).toFixed(1) + ' s',
          ]
            .map((v) => '<td>' + esc(v) + '</td>')
            .join('') +
          '</tr>',
      )
      .join('') +
    '</tbody></table></div></details>'
  );
}
function results({
  learning,
  metrics: rows,
  reviewers,
  holds,
  comparisons,
  efficiency,
  runs,
  outcomes: o,
}) {
  const pct = (n) => (n == null ? '—' : Math.round(n * 100) + '%');
  modal(
    'Results',
    insightsView(learning) +
      (o
        ? '<div class="hint"><strong>' +
          o.verified +
          ' verified changes this month</strong> · ' +
          (o.perVerified == null
            ? 'Cost per change pending'
            : money(o.perVerified) + ' per verified change') +
          '<p>Suggested pace · ' +
          money(o.daily) +
          '/day for ' +
          o.days +
          ' days · ' +
          money(o.share) +
          ' project share remaining</p><small>Counts applied tasks with evidence for every criterion or regression proof when no criteria are set. Includes all project spend.</small></div>' +
          (o.pause
            ? '<p class="problem">One or fewer of the last five decisions led to edits. Consider pausing to review the briefs.</p>'
            : '') +
          o.repeated
            .map(
              (r) =>
                '<p>Repeated blocker ' +
                esc(r.fingerprint) +
                ' · ' +
                r.count +
                ' tasks · ' +
                r.tasks.map(esc).join(', ') +
                '</p>',
            )
            .join('')
        : '') +
      resultTools(reviewers, holds) +
      runComparison(runs) +
      (efficiency?.length
        ? '<details><summary>Prompt usage by stage</summary><p>Token counts come from providers when available. Input sizes below measure individual sections in bytes.</p>' +
          efficiency
            .map(
              (s) =>
                '<div class="reviewFile"><strong>' +
                esc(s.stage.replace('swarm_', '')) +
                ' · ' +
                s.calls +
                ' calls · ' +
                money(s.amount) +
                '</strong><p>' +
                s.input.toLocaleString() +
                ' tokens in · ' +
                s.output.toLocaleString() +
                ' out · ' +
                s.ordinary +
                ' ordinary · ' +
                s.cached +
                ' cached · ' +
                s.written +
                ' cache writes</p><small>' +
                s.repeatedBytes +
                ' B of repeated instructions · ' +
                Object.entries(s.bytes)
                  .filter(([, n]) => n)
                  .sort((a, b) => b[1] - a[1])
                  .map(([k, n]) => esc(k) + ' ' + n.toLocaleString() + ' B')
                  .join(' · ') +
                '</small></div>',
            )
            .join('') +
          '</details>'
        : '') +
      (comparisons.length
        ? '<details><summary>Model comparisons</summary><p>Passing checks does not establish correctness. A passing candidate with automated checks is kept for reuse. Ties favor lower spend, then fewer edits.</p>' +
          comparisons
            .map(
              (e) =>
                '<p>' +
                esc(e.benchmark.task) +
                ' · ' +
                esc(e.batch.slice(0, 8)) +
                ' · ' +
                esc(e.profile) +
                ' · ' +
                esc(e.model) +
                ' · ' +
                esc(e.outcome || 'Running') +
                ' · ' +
                money(e.amount) +
                (e.held ? ' held' : '') +
                ' · ' +
                (e.elapsed || 0) +
                ' ms</p>' +
                (e.benchmark.candidate
                  ? '<button data-do="candidate" data-id="' +
                    esc(e.benchmark.candidate) +
                    '" ' +
                    (e.benchmark.winner ? 'data-winner="' + esc(e.benchmark.candidate) + '"' : '') +
                    '>' +
                    (e.benchmark.winner ? 'Inspect retained candidate' : 'Inspect edits') +
                    '</button>'
                  : '') +
                (e.benchmark.checks || [])
                  .map((c) => esc(c.name) + (c.pass ? ' ✓' : ' ✕') + metricsView(c))
                  .join(''),
            )
            .join('') +
          '</details>'
        : '') +
      '<p>Recorded attempts by worker model and task area. Costs include reviewer requests. Unknown charges are held separately.</p>' +
      (rows.length
        ? '<div class="mapScroll"><table class="results"><thead><tr>' +
          [
            'Model / area',
            'Runs',
            'Applied',
            'Rejected',
            'Revisions won',
            'Estimated',
            'Per change',
            'Held',
            'Avg time',
            'Input saved',
          ]
            .map((s) => '<th>' + s + '</th>')
            .join('') +
          '</tr></thead><tbody>' +
          rows
            .map(
              (r) =>
                '<tr><td>' +
                esc(r.model) +
                '<br>' +
                esc(r.area) +
                '</td>' +
                [
                  r.runs,
                  r.accepted,
                  pct(r.rejectionRate),
                  pct(r.retrySuccess),
                  money(r.used),
                  r.costPerChange === null ? '—' : money(r.costPerChange),
                  money(r.held),
                  Math.round(r.averageMs / 1000) + 's',
                  Math.round(r.savedBytes / 1024) + ' KiB',
                ]
                  .map((v) => '<td>' + v + '</td>')
                  .join('') +
                '</tr>',
            )
            .join('') +
          '</tbody></table></div><p>Revisions won counts revised attempts subsequently approved. Input saved includes shorter excerpts and reused searches.</p>'
        : '<div class="hint">Results will appear after your first tracked run.</div>'),
    true,
  );
}
function metricsView(c) {
  return (c.metrics || [])
    .map(
      (m) =>
        '<p>' +
        esc(m.name) +
        ' · ' +
        m.before +
        ' → ' +
        m.after +
        ' · limit ' +
        Number(m.limit.toFixed(3)) +
        (m.pass ? ' ✓' : ' exceeded') +
        '</p>',
    )
    .join('');
}
function proposalView(p, parent) {
  function rate(r, i, j) {
    if (r.decision !== 'changes' || !p.ratings?.[i]?.length) return '';
    const parts = [p.attempt, i, j];
    return (
      '<div class="buttons"><small id="rating-' +
      esc(parts.join('-')) +
      '">' +
      esc(p.ratings[i][j] || 'Unrated') +
      '</small>' +
      ['useful', 'unnecessary', 'clear']
        .map(
          (s) =>
            '<button data-do="rateFinding" data-id="' +
            esc([...parts, s].join(':')) +
            '">' +
            s +
            '</button>',
        )
        .join('') +
      '</div>'
    );
  }
  const checks = (rows) =>
    (rows || [])
      .map(
        (c) =>
          '<p class="' +
          (c.pass ? 'hint' : 'problem') +
          '">' +
          esc(c.name) +
          ' · ' +
          esc(
            c.proved
              ? 'Failed before fix · passed after'
              : c.deferred
                ? 'Deferred to combined verification'
                : c.pass
                  ? 'Passed'
                  : c.reason,
          ) +
          ' · ' +
          (c.ms == null ? '' : c.ms + ' ms') +
          '</p>' +
          metricsView(c) +
          (c.samples
            ? '<small>' +
              c.successes +
              ' of ' +
              c.samples +
              ' checks passed' +
              (c.flaky ? ' · inconsistent' : '') +
              '</small>'
            : '') +
          (c.pair
            ? '<button data-do="pair" data-id="' +
              esc(c.pair) +
              '">' +
              (c.changed ? 'Compare screenshots' : 'View matching screenshots') +
              '</button><div id="pair-' +
              esc(c.pair) +
              '"></div>'
            : ''),
      )
      .join('');
  return (
    '<p>' +
    esc(p.summary) +
    '</p>' +
    (p.advisories || []).map((a) => '<p class="problem">' + esc(a) + '</p>').join('') +
    (p.refinement
      ? '<details><summary>Planning suggestions</summary>' +
        Object.entries(p.refinement)
          .map(
            ([k, lines]) =>
              '<h3>' + esc(k) + '</h3>' + lines.map((line) => '<p>' + esc(line) + '</p>').join(''),
          )
          .join('') +
        '</details>'
      : '') +
    (p.coverage?.length
      ? '<h3>Acceptance evidence</h3>' +
        p.coverage
          .map(
            (c) =>
              '<p>' +
              esc(c.criterion) +
              ' · <strong>' +
              (c.evidence.length ? c.evidence.map(esc).join(', ') : 'Needs manual review') +
              '</strong></p>',
          )
          .join('')
      : '') +
    checks(p.verification) +
    (p.history || [])
      .map(
        (round, i) =>
          '<details><summary>Revision ' +
          (i + 1) +
          '</summary>' +
          checks(round.checks) +
          round.reports
            .map((r, j) => '<p>' + esc(r.id) + ' · ' + esc(r.summary) + '</p>' + rate(r, i, j))
            .join('') +
          '</details>',
      )
      .join('') +
    p.reports
      .map(
        (r, j) =>
          '<section class="reviewFile"><strong>' +
          esc(r.id) +
          ' · ' +
          (r.decision === 'approve' ? 'Approved' : 'Changes requested') +
          (r.confidence ? ' · ' + esc(r.confidence) + ' confidence' : '') +
          '</strong><p>' +
          esc(r.summary) +
          '</p>' +
          rate(r, p.history.length, j) +
          '</section>',
      )
      .join('') +
    '<h3>Suggested checks</h3><ul>' +
    p.checks
      .map(
        (t, i) =>
          '<li>' +
          esc(t) +
          (parent && /^follow-up:\s*\S/i.test(t)
            ? '<button data-do="followup" data-id="' + esc(parent) + ':' + i + '">Draft task</button>'
            : '') +
          '</li>',
      )
      .join('') +
    '</ul>' +
    p.edits
      .map(
        (e) =>
          '<section class="reviewFile"><h3>' +
          esc(e.file) +
          '</h3><small>Remove</small><pre class="remove">' +
          esc(e.before) +
          '</pre><small>Insert</small><pre class="add">' +
          esc(e.after) +
          '</pre></section>',
      )
      .join('') +
    (p.batch
      ? checks(p.batch.checks) + '<p>' + esc(p.batch.result?.summary || p.batch.reason) + '</p>'
      : '')
  );
}

function impactView(i) {
  if (!i.count) return '<small>No indexed callers found</small>';
  return (
    '<details><summary>Potential impact · ' +
    i.count +
    ' importing files</summary>' +
    [
      ['Routes', i.routes],
      ['Tests', i.tests],
      ['Callers', i.callers],
    ]
      .map(([label, items]) =>
        items.length ? '<p>' + label + ' · ' + items.map(esc).join(' · ') + '</p>' : '',
      )
      .join('') +
    '<small>Relative imports only. Lists are capped.</small></details>'
  );
}
function decisionLog(d, t) {
  modal(
    'Decision log',
    '<h3>' +
      esc(t.title) +
      '</h3><p>' +
      esc(d.route) +
      ' · ' +
      esc(d.profile) +
      '</p>' +
      impactView(d.impact) +
      (d.waiting.length ? '<p>Waiting for ' + d.waiting.map(esc).join(', ') + '</p>' : '') +
      (d.attempts
        .map(
          (e) =>
            '<section class="reviewFile"><h3>' +
            esc(e.outcome || 'Pending') +
            ' · ' +
            money(e.amount) +
            (e.held ? ' held' : e.adjusted ? ' confirmed' : ' estimated') +
            '</h3>' +
            '<p>' +
            esc(e.started ? new Date(e.started).toLocaleString() : 'Earlier run') +
            ' · ' +
            esc(e.route) +
            ' · ' +
            esc(e.model) +
            '</p>' +
            (e.note ? '<p>' + esc(e.note) + '</p>' : '') +
            (e.vote ? '<p>Operator assessment · ' + esc(e.vote) + '</p>' : '') +
            (e.feedback ? '<p>Instructions from last review · ' + esc(e.feedback) + '</p>' : '') +
            (e.reason ? '<p>Requeued · ' + esc(e.reason) + '</p>' : '') +
            (e.files ? '<p>Assigned · ' + e.files.map(esc).join(', ') + '</p>' : '') +
            (e.changed?.length ? '<p>Proposed edits · ' + e.changed.map(esc).join(', ') + '</p>' : '') +
            (e.switches || [])
              .map(
                (s) =>
                  '<p>' +
                  esc(s.from) +
                  ' → ' +
                  esc(s.to) +
                  ' · ' +
                  esc(s.status === 'cooldown' ? 'Provider paused' : 'HTTP ' + s.status) +
                  '</p>',
              )
              .join('') +
            (e.recorded ? '<p>Saved local replay · ' + esc(e.task) + '</p>' : '') +
            (e.reusedSearch ? '<p>Reused matching search plan</p>' : '') +
            (e.context?.length
              ? '<p>References · ' +
                e.context.map((c) => esc(c.file) + ' line ' + c.line).join(', ') +
                '</p>'
              : '') +
            (e.reviewers || [])
              .map(
                (r) =>
                  '<p>' +
                  esc(r.id) +
                  ' · ' +
                  esc(r.decision) +
                  (r.summary ? ' · ' + esc(r.summary) : '') +
                  '</p>',
              )
              .join('') +
            (e.combined
              ? '<p>Combined checks · ' + (e.combined.passed ? 'Passed' : 'Blocked') + '</p>'
              : '') +
            [...(e.checks || []), ...(e.combined?.checks || [])]
              .map(
                (c) =>
                  '<p>' +
                  esc(c.name) +
                  ' · ' +
                  (c.deferred ? 'Deferred' : c.pass ? 'Passed' : 'Failed') +
                  '</p>',
              )
              .join('') +
            (e.usage?.length
              ? '<details><summary>Request costs</summary>' +
                e.usage
                  .map(
                    (u) =>
                      '<p>' + esc(u.profile) + ' · ' + esc(u.stage) + ' · ' + money(u.amount) + '</p>',
                  )
                  .join('') +
                '</details>'
              : '') +
            '</section>',
        )
        .join('') || '<p>No recorded attempts.</p>'),
    true,
  );
}
function resultTools(reviewers, holds) {
  return (
    '<div class="buttons"><button data-do="health">Check setup</button><button data-do="architecture">Project map</button><button data-do="forecast">Forecast</button><button data-do="reruns" ' +
    (state.run ? 'disabled' : '') +
    '>Find retries</button><button data-do="export">Export report</button></div><div id="architecture"></div><div id="diagnostics"></div><div id="forecast"></div><div id="rerunList"></div>' +
    '<small>Reports include file paths, task IDs and usage. Exports omit source, feedback and screenshots.</small>' +
    '<details><summary>Compare provider receipts</summary><label class="stack">Paste a JSON list with attempt, receipt and total USD charge as text or missing usage only. Leave out keys and raw responses.<textarea id="records" maxlength="262144"></textarea></label><button data-do="billing">Compare without saving</button><pre id="billingStatus"></pre><p>Check each suggested amount below before confirming it.</p></details>' +
    '<details><summary>Clean up local artifacts</summary><p>Remove old recordings, screenshots and discarded proposals. Pending reviews, undo backups and accounting are preserved.</p><label>Keep days <input id="retentionDays" type="number" min="1" max="36500" value="' +
    (state.rollout?.retentionDays ?? 30) +
    '"></label> <button data-do="cleanup">Preview cleanup</button><div id="cleanup"></div></details>' +
    holds
      .map(
        (h) =>
          '<details id="settle-' +
          esc(h.id) +
          '"><summary>' +
          esc(h.task) +
          ' · ' +
          money(h.amount) +
          ' held · ' +
          esc(h.month) +
          '</summary><p>' +
          esc(h.id) +
          ' · ' +
          esc(h.started ? new Date(h.started).toLocaleString() : 'Earlier run') +
          ' · ' +
          esc(h.pending?.profile || '') +
          ' · ' +
          esc(h.pending?.stage || '') +
          '</p><p>Match the entire attempt against your billing record. Already recorded · $' +
          (h.known / 1e6).toFixed(6) +
          '</p>' +
          (h.pending?.rates
            ? '<details><summary>Calculate from token usage</summary><label class="stack">Paste the missing request’s usage object only<textarea name="usage" maxlength="6000"></textarea></label><button data-do="receipt" data-id="' +
              esc(h.id) +
              '">Estimate total with original rates</button></details>'
            : '') +
          '<label class="stack">Total USD<input inputmode="decimal" name="charge"></label><label class="stack">Non-secret billing reference<input name="receipt"></label><label><input type="checkbox"> I verified this amount with the provider</label><button data-do="settle" data-id="' +
          esc(h.id) +
          '" ' +
          (state.run ? 'disabled' : '') +
          '>Replace hold</button></details>',
      )
      .join('') +
    (reviewers.length
      ? '<details><summary>Reviewer agreement</summary><p>Compares final reviews with your approvals and ratings. Disagreement is a signal to investigate.</p>' +
        reviewers
          .map(
            (r) =>
              '<p>' +
              esc(r.id) +
              ' · ' +
              esc(r.model) +
              ' · ' +
              r.vetoes +
              ' vetoes in ' +
              r.rounds +
              ' reviews · ' +
              r.disagree +
              ' disagreements in ' +
              r.judged +
              ' rated · ' +
              r.missed +
              ' approvals you flagged · ' +
              r.confirmed +
              ' vetoes supported · ' +
              r.overruled +
              ' disputed · directly rated ' +
              r.useful +
              ' useful and ' +
              r.unnecessary +
              ' unnecessary</p>',
          )
          .join('') +
        '</details>'
      : '')
  );
}

let memoryView;
async function knowledge(reply) {
  if (reply) draw(reply.state);
  memoryView = (await send('knowledge')).result;
  const { lessons, decisions } = memoryView;
  const policy = state.adaptive;
  modal(
    'Project knowledge',
    '<p>Notes stay in this project. Workers and reviewers receive up to six matching enabled notes, newest first. Review them before starting.</p>' +
      '<button class="outline" data-do="editNote">New note</button>' +
      lessons
        .map(
          (n) =>
            '<div class="reviewFile"><button data-do="editNote" data-id="' +
            esc(n.id) +
            '">Edit</button> ' +
            esc(n.kind || 'lesson') +
            ' · ' +
            esc(n.area || 'All areas') +
            ' · ' +
            (n.active ? 'Enabled' : 'Private') +
            '<p>' +
            esc(n.text) +
            '</p></div>',
        )
        .join('') +
      '<h3>Recent decisions</h3><p>' +
      (policy
        ? 'Routing considers ' +
          policy.profiles.map(esc).join(', ') +
          ' after ' +
          policy.minSamples +
          ' outcomes per profile and at least ' +
          (policy.minApproval * 100).toFixed(0) +
          '% applied. Task and area rules take priority.'
        : 'Adaptive routing is off. Set adaptive in swarm.config.json to enable it.') +
      ' Excluding an outcome leaves spending unchanged.</p>' +
      (decisions
        .map(
          (r) =>
            '<div class="reviewFile"><strong>' +
            esc(find(r.task)?.title || r.task) +
            '</strong><p>' +
            esc([r.area, r.profile, r.outcome, money(r.amount)].join(' · ')) +
            '</p>' +
            (r.reason ? '<p>' + esc(r.reason) + '</p>' : '') +
            '<div class="buttons"><button data-do="learn" data-id="' +
            esc(r.id) +
            '">Draft note</button>' +
            (r.eligible
              ? '<button data-do="' +
                (r.ignored ? 'useDecision' : 'ignore') +
                '" data-id="' +
                esc(r.id) +
                '">' +
                (r.ignored ? 'Include in routing' : 'Exclude from routing') +
                '</button>'
              : '') +
            '</div></div>',
        )
        .join('') || '<p>Review a proposal to start building history.</p>'),
  );
}
function editNote(id, learn) {
  const row = memoryView.decisions.find((r) => r.id === id);
  const n = learn
    ? { text: (row.reason || row.summary || '').slice(0, 320), area: row.area }
    : memoryView.lessons.find((n) => n.id === id) || {};
  modal(
    n.id ? 'Edit note' : 'New project note',
    '<label class="stack">Use for<select id="noteArea"><option value="">All areas</option>' +
      [...new Set(state.tasks.map((t) => t.area))]
        .map(
          (a) =>
            '<option value="' +
            esc(a) +
            '" ' +
            (a === n.area ? 'selected' : '') +
            '>' +
            esc(a) +
            '</option>',
        )
        .join('') +
      '</select></label>' +
      '<label class="stack">Remember as<select id="noteKind">' +
      ['lesson', 'architecture', 'convention']
        .map((k) => '<option ' + (k === n.kind ? 'selected' : '') + '>' + k + '</option>')
        .join('') +
      '</select></label>' +
      '<label class="stack">Decision, convention or lesson<textarea id="noteText" maxlength="320">' +
      esc(n.text) +
      '</textarea></label>' +
      '<label class="stack">Expire when these files change (one path per line)<textarea id="noteFiles">' +
      esc((n.files || []).join('\n')) +
      '</textarea></label>' +
      (n.expired ? '<p>Files changed. Review before enabling again.</p>' : '') +
      '<label><input id="noteActive" type="checkbox" ' +
      (n.active ? 'checked' : '') +
      '> Include in matching assignments</label><p>Review suggested wording and remove private information before enabling.</p>' +
      '<div class="buttons"><button class="primary" data-do="saveNote" data-id="' +
      esc(n.id) +
      '">Save note</button>' +
      (n.id
        ? '<button class="danger" data-do="deleteNote" data-id="' + esc(n.id) + '">Delete note</button>'
        : '') +
      '<button data-do="knowledge">Back</button></div>',
  );
}

// Compare only decoded local captures on request. Region annotations stay in this view.
async function compareCaptures(box) {
  const [a, b] = box.querySelectorAll('img');
  await Promise.all([a.decode(), b.decode()]);
  if (a.naturalWidth !== b.naturalWidth || a.naturalHeight !== b.naturalHeight) {
    box.prepend('Capture dimensions changed. Compare the originals below.');
    return;
  }
  const scale = Math.min(1, 1600 / Math.max(a.naturalWidth, a.naturalHeight));
  const canvas = document.createElement('canvas'),
    w = (canvas.width = Math.max(1, Math.round(a.naturalWidth * scale))),
    h = (canvas.height = Math.max(1, Math.round(a.naturalHeight * scale)));
  canvas.className = 'capture';
  canvas.setAttribute('aria-label', 'Proposed screenshot with changed regions outlined');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pixels = (img) => {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  };
  const before = pixels(a),
    after = pixels(b),
    size = 24,
    cols = Math.ceil(w / size),
    tiles = new Set();
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      if (
        before[i] !== after[i] ||
        before[i + 1] !== after[i + 1] ||
        before[i + 2] !== after[i + 2] ||
        before[i + 3] !== after[i + 3]
      )
        tiles.add(Math.floor(y / size) * cols + Math.floor(x / size));
    }
  const regions = [];
  for (const first of tiles) {
    const queue = [first];
    tiles.delete(first);
    let left = w,
      top = h,
      right = 0,
      bottom = 0;
    for (const tile of queue) {
      const x = tile % cols,
        y = Math.floor(tile / cols);
      left = Math.min(left, x * size);
      top = Math.min(top, y * size);
      right = Math.min(w, Math.max(right, (x + 1) * size));
      bottom = Math.min(h, Math.max(bottom, (y + 1) * size));
      for (const n of [tile - cols, tile + cols, x ? tile - 1 : -1, x + 1 < cols ? tile + 1 : -1])
        if (tiles.delete(n)) queue.push(n);
    }
    regions.push({ left, top, right, bottom });
  }
  const title = document.createElement('p'),
    controls = document.createElement('div');
  controls.className = 'buttons';
  function paint() {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(b, 0, 0, w, h);
    title.textContent =
      regions.length +
      ' changed regions' +
      (scale < 1 ? ' at preview resolution' : '') +
      ' · ' +
      regions.filter((r) => !r.expected).length +
      ' unmarked. Mark intentional changes for this view only. Verification stays unchanged.';
    regions.forEach(({ left, top, right, bottom, expected }, i) => {
      ctx.strokeStyle = ctx.fillStyle = expected ? '#08674b' : '#b33214';
      ctx.lineWidth = 2;
      ctx.strokeRect(left + 1, top + 1, right - left - 2, bottom - top - 2);
      if (i < 40) {
        ctx.fillRect(left, top, 22, 16);
        ctx.fillStyle = 'white';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(String(i + 1), left + 3, top + 12);
      }
    });
  }
  for (const [i, r] of regions.slice(0, 40).entries()) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Intentional · ' + (i + 1);
    btn.setAttribute('aria-pressed', 'false');
    btn.onclick = () => {
      r.expected = !r.expected;
      btn.setAttribute('aria-pressed', String(r.expected));
      paint();
    };
    controls.append(btn);
  }
  if (regions.length > 40) controls.append('Only the first 40 regions are numbered.');
  paint();
  const split = document.createElement('canvas'),
    range = document.createElement('input'),
    label = document.createElement('label');
  split.className = 'capture';
  split.width = w;
  split.height = h;
  split.setAttribute('aria-label', 'Before on the left, proposed changes on the right');
  range.type = 'range';
  range.value = '50';
  label.className = 'stack';
  label.append('Slide to compare · Before / Proposed', range);
  const paintSplit = () => {
    const x = Math.round((w * range.valueAsNumber) / 100),
      c = split.getContext('2d');
    c.clearRect(0, 0, w, h);
    c.drawImage(a, 0, 0, w, h);
    c.save();
    c.beginPath();
    c.rect(x, 0, w - x, h);
    c.clip();
    c.clearRect(0, 0, w, h);
    c.drawImage(b, 0, 0, w, h);
    c.restore();
    if (x && x < w) {
      c.fillStyle = '#08674b';
      c.fillRect(x - 1, 0, 2, h);
    }
  };
  range.addEventListener('input', paintSplit);
  paintSplit();
  box.prepend(label, split, title, canvas, controls);
}

async function portfolio() {
  const { result: rows } = await send('portfolio');
  modal(
    'All projects',
    (rows.length
      ? rows
      : [
          {
            ...state,
            total: state.tasks.length,
            done: state.tasks.filter(complete).length,
            blocked: state.tasks.filter((t) => ['changes', 'failed'].includes(t.status)).length,
            review: state.tasks.filter((t) => t.status === 'review').length,
          },
        ]
    )
      .map(
        (r) =>
          '<div class="reviewFile"><strong>' +
          esc(r.name) +
          '</strong><p>' +
          money(r.budget.used) +
          ' estimated · ' +
          money(r.budget.held) +
          ' held · ' +
          money(r.budget.left) +
          ' left in project</p>' +
          r.done +
          '/' +
          r.total +
          ' finished · ' +
          r.review +
          ' to review · ' +
          r.blocked +
          ' blocked' +
          (r.verified != null ? ' · ' + r.verified + ' verified this month' : '') +
          '</div>',
      )
      .join('') +
      (state.sharedLeft == null ? '' : '<p>Shared balance · ' + money(state.sharedLeft) + '</p>'),
  );
}
function quickBudget(info) {
  const s = state.settings,
    field = (id, label, value) =>
      '<label class="stack">' +
      label +
      '<input id="' +
      id +
      '" type="number" min="0.01" step="0.01" value="' +
      value +
      '"></label>';
  modal(
    'Budget & go',
    insightsView(info, true) +
      '<p>' +
      esc(state.name) +
      ' · ' +
      state.budget.month +
      ' UTC · ' +
      (state.offline ? 'Local models only' : 'USD') +
      '</p>' +
      field('overall', 'Monthly budget across open projects ($)', state.overall ?? s.monthly) +
      '<div class="two">' +
      field('projectBudget', 'This project ($)', s.monthly) +
      field('each', 'Per task ($)', s.task ?? s.cap) +
      '</div>' +
      '<p>All three limits reset monthly. Retries, reviews and comparisons count toward each task. Set a lower cap in the task editor if needed.</p>' +
      (state.studio?.['skip-trial'] ? '<details><summary>Optional trial</summary>' : '') +
      '<div class="hint"><button data-do="canaryPlan">Preview trial batch</button> Up to ' +
      (state.rollout?.canaryTasks ?? 2) +
      ' tasks · ' +
      money((state.rollout?.canaryUSD ?? 2) * 1e6) +
      ' maximum. Stops for review.</div>' +
      (state.studio?.['skip-trial'] ? '</details>' : '') +
      '<label><input type="checkbox" id="pilot"> Start with one task and review the result</label>' +
      '<label><input type="checkbox" id="rolling" ' +
      (state.studio?.['skip-trial'] || state.studio?.['auto-approve'] || state.tasks.filter((t) => t.status === 'queued').length > 32 ? 'checked' : '') +
      '> Keep workers busy until the approved queue finishes</label>' +
      '<details><summary>Advanced · concurrency, batch limit and review rules</summary><button data-do="simulate">Compare budgets</button> <button data-do="drafts">Assistant drafts</button><p id="simulation"></p><div class="two">' +
      field('slots', 'Workers', s.parallel) +
      field('batchBudget', 'Per run ($)', s.cap) +
      '</div><p>Ask your assistant to configure prerequisites, provider access, automatic reviewers and test requirements in the project file.</p>' +
      team() +
      '</details>' +
      '<p>Up to ' +
      money(s.cap * 1e6) +
      ' per run with current settings. ' +
      (state.ceiling ? 'Workspace ceiling · ' + money(state.ceiling * 1e6) + '. ' : '') +
      'Preview the next batch before spending. Changes to the shared budget apply to every open project.</p><button class="primary" data-do="quickPlan">Save & preview</button>',
  );
}

function insightsView(info, short = false) {
  if (!info) return '';
  const pilot = info.pilot;
  return (
    (pilot
      ? '<p class="hint">Last task · ' +
        esc(pilot.task) +
        ' · ' +
        money(pilot.amount) +
        ' · ' +
        esc(pilot.outcome) +
        ' · ' +
        esc(pilot.recommendation) +
        '</p>'
      : '') +
    (short
      ? ''
      : info.reviewers
          .map(
            (g) =>
              '<p>' +
              esc(g.area) +
              ' · ' +
              esc(g.id) +
              ' · ' +
              g.useful +
              ' useful of ' +
              g.rated +
              ' ratings · ' +
              esc(g.advice) +
              '</p>',
          )
          .join('') +
        info.repetition
          .map(
            (g) =>
              '<p>' +
              esc(g.profile) +
              ' · ' +
              esc(g.stage) +
              ' · ' +
              g.repeatBytes +
              ' repeated instruction bytes over ' +
              g.calls +
              ' calls</p>',
          )
          .join(''))
  );
}

function disclosure(p) {
  return (
    (p.hosts?.length
      ? '<p class="hint">Remote workers may receive approved context · ' +
        p.hosts.map((h) => esc(h.name) + ' (' + h.profiles.map(esc).join(', ') + ')').join(' · ') +
        '</p>'
      : '') +
    (state.policies?.length ? '<p>Rules · ' + state.policies.map(esc).join(' · ') + '</p>' : '')
  );
}
$('pulse').addEventListener('toggle', async () => {
  if (!$('pulse').open) return;
  try {
    const reply = await send('pulse');
    if (reply.state.projectId === projectId && reply.state.revision >= state.revision) {
      state.tree = reply.result;
      renderTeams(reply.result);
    }
  } catch {
    $('tree').textContent = 'Refreshing team totals…';
  }
});
function renderTeams(rows) {
  const tree = $('tree'),
    open = new Set([...tree.querySelectorAll('details[open]')].map((d) => d.dataset.area));
  const groups = new Map(),
    jobs = new Map();
  function add(map, key, v) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(v);
  }
  for (const r of rows) {
    const slash = r.area.lastIndexOf('/');
    add(groups, slash < 0 ? null : r.area.slice(0, slash), r);
  }
  for (const t of state.tasks) add(jobs, t.area, t);
  function children(area) {
    return (groups.get(area) || [])
      .map((r) => {
        const tasks = jobs.get(r.area) || [];
        const expanded = open.has(r.area);
        return (
          '<details data-area="' +
          esc(r.area) +
          '" ' +
          (expanded ? 'open' : '') +
          '><summary><strong>' +
          esc(r.area.split('/').at(-1)) +
          '</strong> · ' +
          r.done +
          '/' +
          r.total +
          ' resolved · ' +
          r.active +
          ' active · ' +
          money(r.used || 0) +
          (r.held ? ' + ' + money(r.held) + ' held' : '') +
          '<progress aria-label="Resolved" value="' +
          r.done +
          '" max="' +
          r.total +
          '"></progress></summary>' +
          (expanded
            ? children(r.area) +
              tasks
                .slice()
                .sort(
                  (a, b) =>
                    Number(['running', 'checking'].includes(b.status)) -
                    Number(['running', 'checking'].includes(a.status)),
                )
                .slice(0, 40)
                .map(
                  (t) =>
                    '<div class="workerNode">' +
                    badge(t) +
                    ' ' +
                    esc(t.title) +
                    ' · ' +
                    esc(t.route) +
                    '</div>',
                )
                .join('') +
              (tasks.length > 40
                ? '<small>Showing 40 assignments. See the queue for all tasks.</small>'
                : '')
            : '') +
          '</details>'
        );
      })
      .join('');
  }
  const focus = document.activeElement?.closest('#tree details')?.dataset.area;
  tree.innerHTML = children(null) || '<p>No teams yet.</p>';
  if (focus)
    [...tree.querySelectorAll('details')]
      .find((d) => d.dataset.area === focus)
      ?.querySelector('summary')
      .focus({ preventScroll: true });
}
$('tree').addEventListener('click', (e) => {
  const item = e.target.closest('summary')?.parentElement;
  if (!item) return;
  e.preventDefault();
  item.open = !item.open;
  if (state.tree) renderTeams(state.tree);
});
function executive(s) {
  const usd = (n) => money(n * 1e6);
  modal(
    'Project summary',
    '<h3>' +
      usd(s.spentUSD) +
      ' spent · ' +
      usd(s.heldUSD) +
      ' held · ' +
      usd(s.availableUSD) +
      ' available</h3>' +
      '<p>' +
      s.verified +
      ' verified edits this month · ' +
      s.queued +
      ' queued · ' +
      s.attentionCount +
      ' need attention · ' +
      s.drafts +
      ' drafts</p>' +
      '<p>' +
      (s.latestRun ? esc(s.latestRun) + '<br>' : '') +
      esc(s.plan.action) +
      '</p>' +
      (s.plan.ready.length
        ? '<p>Next in priority order · ' +
          s.plan.ready.map((r) => esc(find(r.id)?.title || r.id)).join(' → ') +
          '</p>'
        : '') +
      s.attention.map((t) => '<p>' + badge(t) + ' ' + esc(t.title) + '</p>').join('') +
      '<h3>Recent changes</h3>' +
      (s.recentChanges
        .map((t) => '<p><strong>' + esc(t.title) + '</strong> ' + esc(t.summary) + '</p>')
        .join('') || '<p>No changes applied yet.</p>') +
      '<h3>How far could the budget go?</h3>' +
      s.scenarios
        .map(
          (c) =>
            '<p><strong>' +
            usd(c.budgetUSD) +
            '</strong> · ' +
            c.readyWithinBudget +
            ' ready now · ' +
            (c.estimatedVerified == null
              ? 'Collecting verified results'
              : c.estimatedVerified + ' estimated verified edits') +
            '</p>',
        )
        .join('') +
      '<small>' +
      esc(s.forecastBasis) +
      '</small>' +
      (s.sharedResearch.length || s.duplicates.length
        ? '<h3>Possible overlapping work</h3>' +
          [...s.duplicates, ...s.sharedResearch]
            .map((ids) => '<p>' + ids.map((id) => esc(find(id)?.title || id)).join(' · ') + '</p>')
            .join('')
        : '') +
      '<details><summary>History · ' +
      s.history.count +
      ' entries</summary><p>Save this fingerprint separately to check history later.</p><pre>' +
      esc(s.history.head || 'No runs yet') +
      '</pre></details>',
  );
}
function pickChanges() {
  const tasks = state.tasks.filter((t) => t.status === 'review');
  modal(
    'Check changes together',
    '<p>Choose proposals you have inspected. Whole review groups are included automatically.</p>' +
      (tasks.length
        ? tasks
            .map(
              (t) =>
                '<label class="stack"><span><input type="checkbox" name="mergeTask" value="' +
                esc(t.id) +
                '"> ' +
                esc(t.title) +
                '</span></label>',
            )
            .join('') + '<button data-do="checkCombined">Run combined checks</button>'
        : '<p>No proposals ready for review.</p>'),
  );
}
async function checkChanges() {
  const ids = [...dialog.querySelectorAll('[name=mergeTask]:checked')].map((el) => el.value);
  const { result: p } = await send('integrationPreview', { ids });
  confirmation = { ids, token: p.token };
  modal(
    'Review combined changes',
    '<p>' +
      p.ids.map((id) => esc(find(id)?.title)).join(' · ') +
      '</p><pre>' +
      p.files.map(esc).join('\n') +
      '</pre>' +
      impactView(p.affected) +
      '<p>Import and consistency checks passed. ' +
      (p.passed.length
        ? 'Additional checks · ' + p.passed.map(esc).join(', ')
        : 'No additional checks configured.') +
      '</p><p>Inspect these proposals before approving. A failed check after writing restores this group.</p>' +
      p.reviews.map((r, i) => '<h3>' + esc(find(p.ids[i]).title) + '</h3>' + proposalView(r)).join('') +
      '<p>Changes will be applied together.</p><button class="primary" data-do="integrate">Approve &amp; apply together</button>',
    true,
  );
}

function guardView(plan) {
  return (
    (state.checkImage
      ? '<p>Verification uses a local container · ' + esc(state.checkImage.slice(0, 19)) + '</p>'
      : '') +
    (plan.expiresAt
      ? '<p>Preview expires ' + esc(new Date(plan.expiresAt).toLocaleString()) + '</p>'
      : '') +
    (plan.confirmUSD
      ? '<label class="stack">Enter ' +
        esc(plan.confirmUSD) +
        ' to confirm the USD reservation<input autocomplete="off" inputmode="decimal" id="confirmCost"></label>'
      : '')
  );
}
function answerMenu(p) {
  const questions = p?.checks?.filter((x) => /^Ask: /i.test(x));
  if (!questions?.length) return '';
  return (
    '<div class="hint"><strong>Worker question</strong><p>' +
    questions.map(esc).join('<br>') +
    '</p>' +
    (p.answers?.length
      ? '<label class="stack">Include a team finding on revision<select id="teamAnswer"><option value="">No additional context</option>' +
        p.answers
          .map(
            (a) =>
              '<option value="' + esc(a.id) + '">' + esc(a.title) + ' · ' + esc(a.shared) + '</option>',
          )
          .join('') +
        '</select></label>'
      : 'Use revision feedback to answer.') +
    '</div>'
  );
}
function showCompletion(r) {
  const cash = (n) => money(Math.round(n * 1e6));
  const pace = r.pacing,
    { share, checked, tips } = r.digest;
  displayedDigest = share;
  const list = (title, items, fn, empty = '') =>
    items.length
      ? '<h3>' +
        esc(title) +
        '</h3>' +
        items.slice(0, 60).map(fn).join('') +
        (items.length > 60
          ? '<small>First 60 shown. Download the full report for all entries.</small>'
          : '')
      : empty;
  const sample = r.trial;
  modal(
    'Needs your attention',
    '<div class="buttons"><strong>' +
      r.completed +
      ' of ' +
      r.total +
      ' completed · ' +
      r.skipped +
      ' skipped</strong><button data-do="exportCompletion">Download completion report</button></div>' +
      '<div class="hint"><strong>' +
      (checked ? 'Since you last checked in this tab' : 'Past 24 hours') +
      '</strong><p>' +
      share.settledStarted +
      ' settled requests or batches started · ' +
      cash(share.settledUSD) +
      ' estimated · ' +
      cash(share.heldUSD) +
      ' held across all dates.</p><button data-do="exportDigest">Download anonymous summary</button><small> Includes counts, dates and estimated costs only. The full report contains private details.</small></div>' +
      (pace.riskLeftUSD === null
        ? ''
        : '<p>' +
          cash(pace.exposedUSD) +
          ' at risk · ' +
          cash(pace.riskLeftUSD) +
          ' left before the risk limit.</p>') +
      (sample
        ? '<div class="hint"><strong>Last trial batch · ' +
          sample.passed +
          ' of ' +
          sample.ids.length +
          ' ready or approved</strong><p>' +
          money(sample.spent) +
          ' spent · ' +
          money(sample.held) +
          ' held. ' +
          esc(sample.next) +
          '</p></div>'
        : '') +
      (r.qualityPause
        ? '<p>Last quality pause · ' +
          r.qualityPause.passed +
          ' of ' +
          r.qualityPause.sample +
          ' passed on ' +
          esc(new Date(r.qualityPause.at).toLocaleDateString()) +
          '</p>'
        : '') +
      (r.projectReview
        ? '<p>Last independent project review · ' +
          esc(r.projectReview.decision) +
          ' · ' +
          esc(new Date(r.projectReview.at).toLocaleDateString()) +
          '</p>'
        : '') +
      list(
        'Decisions and questions',
        r.inbox,
        (i) =>
          '<div class="decisionRow"><strong>' +
          esc(i.status) +
          '</strong><span>' +
          esc(i.title) +
          '</span>' +
          (i.status === 'charge'
            ? '<button data-do="stats">Results</button>'
            : i.id
              ? '<button data-do="inspectItem" data-id="' + esc(i.id) + '">Inspect task</button>'
              : '') +
          '</div>',
        '<p>No outstanding decisions.</p>',
      ) +
      list('Run efficiency', r.runAnalysis, (run, i) => {
        const per = (n) =>
          n === null ? 'Awaiting verification or settlement' : cash(n) + ' per verified edit';
        return (
          '<details ' +
          (i === 0 ? 'open' : '') +
          '><summary>' +
          (i === 0 ? 'Latest batch' : 'Batch ' + esc(run.batch.slice(0, 8))) +
          ' · ' +
          run.tasks +
          (run.tasks === 1 ? ' task · ' : ' tasks · ') +
          cash(run.spentUSD) +
          ' settled · ' +
          (run.elapsedMs / 1000).toFixed(1) +
          ' s</summary>' +
          '<p>' +
          run.verified +
          ' verified and applied · ' +
          per(run.costPerVerifiedUSD) +
          ' · ' +
          cash(run.heldUSD) +
          ' held</p>' +
          run.suggestions.map((s) => '<p class="hint">' + esc(s) + '</p>').join('') +
          run.workers
            .map(
              (w) =>
                '<p><strong>' +
                esc(w.name) +
                '</strong> · ' +
                w.attempts +
                (w.attempts === 1 ? ' attempt · ' : ' attempts · ') +
                w.applied +
                ' applied · ' +
                w.verified +
                ' verified · ' +
                cash(w.spentUSD) +
                ' · ' +
                per(w.costPerVerifiedUSD) +
                '</p>',
            )
            .join('') +
          run.reviewers
            .map(
              (v) =>
                '<p><strong>' +
                esc(v.name) +
                '</strong> · ' +
                v.reviews +
                (v.reviews === 1 ? ' review · ' : ' reviews · ') +
                v.changes +
                ' change requests · ' +
                v.useful +
                ' rated useful · ' +
                v.unnecessary +
                ' rated unnecessary · ' +
                cash(v.recordedUSD) +
                ' attributed</p>',
            )
            .join('') +
          '<small>Reviewer costs are included in task costs. ' +
          (run.unattributedReviewUSD
            ? cash(run.unattributedReviewUSD) + ' of older reviews lack individual cost records. '
            : '') +
          'Shared reviews count toward the batch. ' +
          Math.round(run.referenceBytes / 1024) +
          ' KiB of references, ' +
          Math.round(run.repeatedInstructionBytes / 1024) +
          ' KiB of repeated instructions, ' +
          run.reusedSearches +
          ' searches reused.</small></details>'
        );
      }) +
      list(
        'Staffing suggestions',
        tips,
        (g) =>
          '<p><strong>' +
          esc(g.area) +
          '</strong> · ' +
          g.waiting +
          ' queued, ' +
          g.review +
          ' in review, ' +
          g.done +
          ' completed and ' +
          g.failed +
          ' unsuccessful attempts this month. ' +
          esc(g.suggestion) +
          '</p>',
      ) +
      list(
        'Possible shared causes',
        r.patterns,
        (g) =>
          '<p>' +
          esc(g.label) +
          ' · ' +
          g.ids.length +
          ' tasks · ' +
          esc(g.ids.slice(0, 5).join(', ')) +
          '</p>',
      ) +
      list(
        'Check for conflicting definitions',
        r.conflicts,
        (c) => '<p>' + esc(c.name) + ' differs across ' + esc(c.files.join(', ')) + '</p>',
      ) +
      list(
        'Inconsistent checks',
        r.flaky,
        (c) =>
          '<p>' +
          esc(c.check) +
          ' · ' +
          esc(c.task) +
          ' · ' +
          c.passed +
          ' of ' +
          c.samples +
          ' passed</p>',
      ) +
      '<h3>Budget pace</h3><p>' +
      cash(pace.availableUSD) +
      ' available for regular work · ' +
      cash(pace.perDayUSD) +
      ' per remaining day · ' +
      cash(pace.reviewUSD) +
      ' reserved for review · ' +
      cash(pace.repairUSD) +
      ' for repairs</p>' +
      list(
        'Team results this month',
        r.teams,
        (t) =>
          '<p><strong>' +
          esc(t.area) +
          '</strong> · ' +
          cash(t.spentUSD) +
          ' spent · ' +
          t.applied +
          ' applied · ' +
          t.verified +
          ' verified' +
          (t.verifiedPerDollar === null
            ? ''
            : ' · ' + t.verifiedPerDollar.toFixed(2) + ' verified per dollar') +
          (t.costPerAppliedUSD === null ? '' : ' · ' + cash(t.costPerAppliedUSD) + ' per applied task') +
          '</p>',
      ) +
      list(
        'Projected finish by phase',
        r.timeline,
        (t) =>
          '<div class="decisionRow"><strong>' +
          esc(t.phase) +
          '</strong><span>' +
          t.tasks +
          ' tasks</span><span>' +
          (t.finishMs === null
            ? 'Collecting timings'
            : '~' + Math.ceil(t.finishMs / 60000) + ' min from now') +
          '</span></div>',
      ) +
      list(
        'Release comparisons',
        r.trends,
        (t) =>
          '<p>' +
          esc(t.area + ' · ' + t.check + ' · ' + t.metric) +
          ' · ' +
          t.points
            .slice(-2)
            .map((p) => esc(p.release) + ' ' + p.value)
            .join(' → ') +
          (t.regression ? ' · Review increase' : '') +
          '</p>',
      ) +
      '<details><summary>Assignment decisions</summary>' +
      list(
        'Worker outcomes',
        r.decisions,
        (d) =>
          '<p><strong>' +
          esc(d.id) +
          '</strong> · ' +
          esc(d.why) +
          ' · ' +
          esc(d.model) +
          ' · ' +
          esc(d.reason || 'Configured route') +
          (d.concurrency
            ? ' · ' +
              d.concurrency.from +
              ' → ' +
              d.concurrency.to +
              ' workers (' +
              esc(d.concurrency.reason) +
              ')'
            : '') +
          (d.reusedSearch ? ' · Reused file search' : '') +
          ' · ' +
          d.changed +
          ' files changed · ' +
          d.checks +
          ' checks · ' +
          d.vetoes +
          ' objections</p>',
      ) +
      '</details><small>' +
      esc(r.basis) +
      '</small>',
    true,
  );
}
