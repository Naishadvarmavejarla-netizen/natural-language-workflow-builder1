/* Interface. All user and service data goes in through textContent or .value, never as HTML. */
(function () {
  'use strict';
  const SB = window.Signalbox;
  const $ = id => document.getElementById(id);
  let plan = { steps: [] }, lastRun = null, log = [], busy = false;

  const EXAMPLES = {
    'Weather alert': 'Get the weather in Amaravati, if temperature is above 30 notify me "Carry water"',
    'Pending orders': 'Load orders, keep pending orders, total amount, then make a report titled "Pending value" and download it',
    'Failure recovery': 'Check the flaky service then notify me "Service is back"'
  };

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k in node) node[k] = v;
      else node.setAttribute(k, v);
    });
    node.append(...children);
    return node;
  }

  const show = v => v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);

  function control(value, options, onchange, multiline) {
    if (options) {
      const opts = options.includes(value) ? options : [value ?? '', ...options];
      return el('select', { onchange: e => onchange(e.target.value) },
        ...opts.map(o => el('option', { value: o, textContent: o || 'choose', selected: o === value })));
    }
    return el(multiline ? 'textarea' : 'input', { value: show(value), onchange: e => onchange(e.target.value) });
  }

  const labelled = (text, input, wide) => el('label', { className: wide ? 'wide' : '' }, text, input);

  function defaults(action, previous) {
    return Object.fromEntries(Object.entries(SB.ACTIONS[action].params).map(([k, s]) =>
      [k, s.default === '' && (s.type === 'list' || s.type === 'any' || k === 'text') && previous ? `{{${previous}}}` : s.default]));
  }

  function newId() {
    let n = 1;
    while (plan.steps.some(s => s.id === 's' + n)) n++;
    return 's' + n;
  }

  /* Any edit after a run clears the lamps. Resume stays only if the finished steps are untouched. */
  function changed() {
    if (lastRun && JSON.stringify(plan.steps.slice(0, lastRun.failedAt)) !== lastRun.prefix) lastRun = null;
    render();
  }

  function stepView(step, i) {
    const action = SB.ACTIONS[step.action];
    const move = d => { const [s] = plan.steps.splice(i, 1); plan.steps.splice(i + d, 0, s); changed(); };
    const set = (obj, k) => v => { obj[k] = v; changed(); };

    const head = el('div', { className: 'head' },
      el('span', { className: 'step-id', textContent: step.id }),
      control(step.action, Object.keys(SB.ACTIONS), v => {
        step.action = v;
        step.params = defaults(v, plan.steps[i - 1]?.id);
        changed();
      }),
      el('span', { className: 'state' }),
      el('button', { textContent: '↑', disabled: i === 0, onclick: () => move(-1), 'aria-label': 'Move step up' }),
      el('button', { textContent: '↓', disabled: i === plan.steps.length - 1, onclick: () => move(1), 'aria-label': 'Move step down' }),
      el('button', { textContent: 'Remove', onclick: () => { plan.steps.splice(i, 1); changed(); } }));
    head.children[1].setAttribute('aria-label', 'Action');

    const fields = el('div', { className: 'fields' });
    step.params = step.params || {};
    Object.entries(action?.params || {}).forEach(([k, spec]) => {
      const isRef = /\{\{/.test(show(step.params[k]));
      fields.append(labelled(k, control(step.params[k], isRef ? null : spec.values, set(step.params, k), spec.multiline), spec.multiline));
    });

    const w = step.when;
    const flow = el('div', { className: 'fields' },
      labelled('Run this step', control(w ? 'only if' : 'always', ['always', 'only if'], v => {
        if (v === 'always') delete step.when;
        else step.when = { left: i ? `{{${plan.steps[i - 1].id}}}` : '1', op: 'not_empty', right: '' };
        changed();
      })));
    if (w) flow.append(
      labelled('Value', control(w.left, null, set(w, 'left'))),
      labelled('Comparison', control(w.op, SB.OPS, set(w, 'op'))),
      labelled('Against', control(w.right, null, set(w, 'right'))));
    flow.append(labelled('If it fails', control(step.onError || 'stop', SB.POLICIES, set(step, 'onError'))));
    if (step.onError === 'retry') flow.append(labelled('Retries (0 to 5)', control(step.retries ?? 2, null, v => { step.retries = Number(v); changed(); })));
    if (step.onError === 'fallback') flow.append(labelled('Fallback value', control(step.fallback ?? '', null, set(step, 'fallback'))));

    return el('li', { className: 'step' }, el('div', { className: 'box' }, head, fields, flow));
  }

  function render() {
    $('steps').replaceChildren(...plan.steps.map(stepView));
    const errors = plan.steps.length ? SB.validatePlan(plan) : [];
    $('problems').replaceChildren(...errors.map(e => el('li', { textContent: (e.step === null ? '' : `Step ${e.step + 1}: `) + e.message })));
    $('run').disabled = busy || !plan.steps.length || errors.length > 0;
    $('resume').hidden = !lastRun;
    $('resume').disabled = errors.length > 0;
    if (lastRun) $('resume').textContent = `Resume from step ${lastRun.failedAt + 1}`;
    $('json').value = JSON.stringify(plan, null, 2);
  }

  function addLog(entry) {
    const li = el('li', { className: entry.level },
      `${entry.time.slice(11, 19)} UTC ${entry.step ? entry.step + ' ' : ''}${entry.message}`);
    if (entry.data !== undefined) li.append(el('pre', { textContent: SB.toText(entry.data) }));
    $('log').append(li);
    log.push(entry);
    $('export').disabled = false;
  }

  function download(name, body) {
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function lock(on) {
    busy = on;
    document.querySelectorAll('.ask button, .ask textarea, main section button, main section input, main section select, main section textarea')
      .forEach(n => (n.disabled = on));
  }

  async function run(resume) {
    const previous = resume ? lastRun : null;
    if (!previous) { log = []; $('log').replaceChildren(); $('files').replaceChildren(); $('toasts').replaceChildren(); }
    lastRun = null;
    render();
    lock(true);
    const snapshot = JSON.parse(JSON.stringify(plan));
    const result = await SB.runPlan(snapshot, {
      from: previous?.failedAt,
      outputs: previous?.outputs,
      onLog: addLog,
      onStatus: (i, s) => {
        const node = $('steps').children[i];
        node.dataset.status = s;
        node.querySelector('.state').textContent = s;
      },
      notify: m => $('toasts').append(el('div', { className: 'toast', textContent: m })),
      file: f => $('files').append(el('button', { textContent: `Download ${f.name}`, onclick: () => download(f.name, f.body) }))
    });
    lock(false);
    if (result.failedAt !== null) {
      lastRun = { failedAt: result.failedAt, outputs: result.outputs, prefix: JSON.stringify(plan.steps.slice(0, result.failedAt)) };
    }
    // Refresh buttons without redrawing the track, so the lamps stay lit.
    $('run').disabled = false;
    $('steps').querySelectorAll('.head button').forEach((b, n) => {
      const i = Math.floor(n / 3);
      b.disabled = (n % 3 === 0 && i === 0) || (n % 3 === 1 && i === plan.steps.length - 1);
    });
    $('resume').hidden = !lastRun;
    $('resume').disabled = false;
    if (lastRun) $('resume').textContent = `Resume from step ${lastRun.failedAt + 1}`;
  }

  async function build() {
    const request = $('request').value.trim();
    const key = $('key').value.trim();
    if (!request) { $('note').textContent = 'Type what you want done first.'; return; }
    let result, note = '';
    $('build').disabled = true;
    $('note').textContent = key ? 'Asking Gemini…' : '';
    try {
      if (key) result = await SB.geminiPlan(request, { key, model: $('model').value.trim() });
    } catch (e) {
      note = `${e.message} Used the built-in rules instead. `;
    }
    result = result || SB.ruleBasedPlan(request);
    $('build').disabled = false;
    if (result.unmatched.length) note += `Not turned into steps: “${result.unmatched.join('”, “')}”. Reword it or add a step yourself.`;
    if (!result.plan.steps.length) note += ' No safe action matches this request.';
    $('note').textContent = note;
    plan = result.plan;
    lastRun = null;
    render();
  }

  $('build').onclick = build;
  $('run').onclick = () => run(false);
  $('resume').onclick = () => run(true);
  $('add').onclick = () => {
    plan.steps.push({ id: newId(), action: 'notify', params: { message: 'Done' }, onError: 'stop' });
    changed();
  };
  $('apply').onclick = () => {
    try {
      const next = JSON.parse($('json').value);
      if (!Array.isArray(next.steps) || next.steps.some(s => !s || typeof s !== 'object')) throw new Error('it needs a "steps" list of objects.');
      plan = next;
      $('note').textContent = '';
      changed();
    } catch (e) { $('note').textContent = `JSON not applied: ${e.message}`; }
  };
  $('export').onclick = () => download('run-log.json', JSON.stringify(log, null, 2));
  Object.entries(EXAMPLES).forEach(([name, text]) =>
    $('examples').after(el('button', { className: 'chip', textContent: name, onclick: () => { $('request').value = text; build(); } })));

  build();
})();
