/* Validates a plan, then runs it step by step with conditions and recovery. */
(function (root) {
  'use strict';
  const SB = root.Signalbox;
  const POLICIES = ['stop', 'skip', 'retry', 'fallback'];
  const MAX_STEPS = 20;
  const REF = /\{\{\s*([A-Za-z]\w*)((?:\.\w+)*)\s*\}\}/g;
  const WHOLE = /^\{\{\s*([A-Za-z]\w*)((?:\.\w+)*)\s*\}\}$/;
  const has = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

  const refsIn = v => typeof v === 'string' ? [...v.matchAll(REF)].map(m => m[1]) : [];

  function checkType(spec, v) {
    if (v === undefined || v === null || (v === '' && spec.type !== 'string' && spec.type !== 'any')) {
      return spec.required ? 'is required' : null;
    }
    if (spec.type === 'number') {
      if (String(v).trim() === '' || !Number.isFinite(+v)) return 'must be a number';
      if (spec.min !== undefined && +v < spec.min) return `must be at least ${spec.min}`;
      if (spec.max !== undefined && +v > spec.max) return `must be at most ${spec.max}`;
    } else if (spec.type === 'enum') {
      if (!spec.values.includes(v)) return `must be one of: ${spec.values.join(', ')}`;
    } else if (spec.type === 'list') {
      if (!Array.isArray(v)) return 'must be a list of rows';
    } else if (spec.type === 'string') {
      if (typeof v === 'object') return 'must be text';
      if (spec.required && String(v).trim() === '') return 'is required';
      if (String(v).length > spec.max) return `is longer than ${spec.max} characters`;
    }
    return null;
  }

  /* Static checks, run before anything executes. Returns a list of {step, message}. */
  function validatePlan(plan) {
    const errors = [];
    if (!plan || !Array.isArray(plan.steps)) return [{ step: null, message: 'A plan needs a "steps" list.' }];
    if (!plan.steps.length) return [{ step: null, message: 'The plan has no steps.' }];
    if (plan.steps.length > MAX_STEPS) return [{ step: null, message: `A plan can have at most ${MAX_STEPS} steps.` }];
    const seen = new Set();
    plan.steps.forEach((s, i) => {
      const fail = message => errors.push({ step: i, message });
      if (!s || typeof s !== 'object') return fail('Step is not an object.');
      if (!/^[A-Za-z]\w*$/.test(s.id || '')) fail('Step needs a simple id such as s1.');
      if (seen.has(s.id)) fail(`Duplicate id "${s.id}".`);
      const checkRefs = v => refsIn(v).forEach(r => { if (!seen.has(r)) fail(`{{${r}}} must point to an earlier step.`); });
      if (!has(SB.ACTIONS, s.action)) { fail(`"${s.action}" is not an allowed action.`); seen.add(s.id); return; }
      const specs = SB.ACTIONS[s.action].params;
      const params = s.params || {};
      Object.keys(params).forEach(k => { if (!has(specs, k)) fail(`Unknown setting "${k}".`); });
      Object.entries(specs).forEach(([k, spec]) => {
        const v = params[k];
        if (refsIn(v).length) return checkRefs(v);
        const problem = checkType(spec, v);
        if (problem) fail(`${k} ${problem}.`);
      });
      if (s.when) {
        if (!SB.OPS.includes(s.when.op)) fail('Condition has an unknown operator.');
        if (s.when.left === undefined || s.when.left === '') fail('Condition needs a left side.');
        checkRefs(s.when.left); checkRefs(s.when.right);
      }
      if (s.onError && !POLICIES.includes(s.onError)) fail('Unknown failure policy.');
      if (s.retries !== undefined && !(Number.isInteger(s.retries) && s.retries >= 0 && s.retries <= 5)) fail('Retries must be a whole number from 0 to 5.');
      seen.add(s.id);
    });
    return errors;
  }

  function lookup(outputs, id, path) {
    let v = outputs[id];
    for (const key of path.split('.').filter(Boolean)) {
      if (!has(v, key)) throw new Error(`{{${id}${path}}} does not exist in that step's output.`);
      v = v[key];
    }
    return v;
  }

  function resolve(value, outputs) {
    if (typeof value !== 'string') return value;
    const whole = value.match(WHOLE);
    if (whole) return lookup(outputs, whole[1], whole[2]);
    return value.replace(REF, (_, id, path) => SB.toText(lookup(outputs, id, path)));
  }

  function checkOutput(type, v) {
    const ok = type === 'list' ? Array.isArray(v)
      : type === 'number' ? Number.isFinite(v)
      : type === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v)
      : typeof v === 'string';
    if (!ok) throw new Error(`Output check failed: expected a ${type}.`);
  }

  async function attemptStep(step, outputs, ctx, attempt) {
    const action = SB.ACTIONS[step.action];
    const params = {};
    for (const [k, spec] of Object.entries(action.params)) {
      let v = resolve((step.params || {})[k], outputs);
      const problem = checkType(spec, v);
      if (problem) throw new Error(`Input check failed: ${k} ${problem}.`);
      if (spec.type === 'number') v = +v;
      if (spec.type === 'string') v = String(v ?? '');
      params[k] = v;
    }
    const out = await action.run(params, { ...ctx, attempt });
    checkOutput(action.output, out);
    return out;
  }

  /*
   * options: onLog(entry), onStatus(index, status), notify, file, fetch, delay,
   *          from (index to resume at), outputs (results of earlier steps)
   */
  async function runPlan(plan, options = {}) {
    const errors = validatePlan(plan);
    if (errors.length) return { ok: false, errors, outputs: {}, log: [], failedAt: null };

    const from = options.from || 0;
    const outputs = { ...(options.outputs || {}) };
    const log = [];
    const ctx = {
      notify: options.notify || (() => {}),
      file: options.file || (() => {}),
      fetch: options.fetch || ((...a) => root.fetch(...a))
    };
    const delay = options.delay ?? 300;
    const status = (i, s) => options.onStatus && options.onStatus(i, s);
    const write = (level, step, message, data) => {
      const entry = { time: new Date().toISOString(), level, step: step ? step.id : null, message };
      if (data !== undefined) entry.data = data;
      log.push(entry);
      if (options.onLog) options.onLog(entry);
    };

    write('info', null, from ? `Resuming at step ${from + 1}.` : `Run started with ${plan.steps.length} steps.`);

    for (let i = from; i < plan.steps.length; i++) {
      const step = plan.steps[i];
      const name = SB.ACTIONS[step.action].label;
      const policy = step.onError || 'stop';
      status(i, 'running');

      const needed = [step.when?.left, step.when?.right, ...Object.values(step.params || {})].flatMap(refsIn);
      const missing = needed.find(id => !has(outputs, id));
      if (missing) {
        write('skip', step, `${name} skipped: ${missing} produced no result.`);
        status(i, 'skipped');
        continue;
      }

      const tries = policy === 'retry' ? 1 + (step.retries ?? 2) : 1;
      let done = false, error;
      try {
        if (step.when) {
          const left = resolve(step.when.left, outputs), right = resolve(step.when.right, outputs);
          if (!SB.compare(left, step.when.op, right)) {
            write('skip', step, `${name} skipped: condition is false (${brief(left)} ${step.when.op} ${brief(right)}).`);
            status(i, 'skipped');
            continue;
          }
          write('info', step, `Condition is true (${brief(left)} ${step.when.op} ${brief(right)}).`);
        }
        for (let attempt = 1; attempt <= tries && !done; attempt++) {
          try {
            outputs[step.id] = await attemptStep(step, outputs, ctx, attempt);
            done = true;
            write('ok', step, `${name} finished${attempt > 1 ? ` on attempt ${attempt}` : ''}.`, outputs[step.id]);
            status(i, attempt > 1 ? 'recovered' : 'ok');
          } catch (e) {
            error = e;
            if (attempt < tries) {
              write('warn', step, `${e.message} Retrying.`);
              await new Promise(r => setTimeout(r, delay * attempt));
            }
          }
        }
      } catch (e) { error = e; }

      if (done) continue;

      if (policy === 'fallback') {
        outputs[step.id] = fallbackValue(SB.ACTIONS[step.action].output, step.fallback);
        if (outputs[step.id] !== undefined) {
          write('warn', step, `${error.message} Using the fallback value.`, outputs[step.id]);
          status(i, 'recovered');
          continue;
        }
        delete outputs[step.id];
        write('error', step, 'The fallback value does not match the output type.');
      }
      if (policy === 'skip') {
        write('warn', step, `${error.message} Skipping and carrying on.`);
        status(i, 'skipped');
        continue;
      }
      write('error', step, `${name} failed: ${error.message}`);
      status(i, 'failed');
      write('error', null, 'Run stopped. Edit the step, then resume from it.');
      return { ok: false, errors: [], outputs, log, failedAt: i };
    }
    write('info', null, 'Run finished.');
    return { ok: true, errors: [], outputs, log, failedAt: null };
  }

  function fallbackValue(type, raw) {
    const text = raw ?? '';
    try {
      const v = type === 'string' ? String(text) : typeof text === 'string' ? JSON.parse(text) : text;
      checkOutput(type, v);
      return v;
    } catch { return undefined; }
  }

  const brief = v => { const s = JSON.stringify(v) ?? 'nothing'; return s.length > 40 ? s.slice(0, 37) + '...' : s; };

  Object.assign(SB, { validatePlan, runPlan, POLICIES });
})(typeof globalThis !== 'undefined' ? globalThis : this);
