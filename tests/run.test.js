const test = require('node:test');
const assert = require('node:assert');
require('../js/actions.js'); require('../js/engine.js'); require('../js/planner.js');
const SB = globalThis.Signalbox;
const plan = t => SB.ruleBasedPlan(t).plan;
const run = (p, o) => SB.runPlan(p, { delay: 0, ...o });

test('sentence becomes a plan and runs', async () => {
  const p = plan('Load students with marks above 75, sort by marks, then count them and save as csv');
  assert.deepStrictEqual(p.steps.map(s => s.action), ['load_data', 'filter', 'sort', 'count', 'save_file']);
  let file;
  const r = await run(p, { file: f => (file = f) });
  assert.ok(r.ok);
  assert.strictEqual(r.outputs.s4, 3);
  assert.match(file.body, /^name,branch,marks,attendance\nAsha/);
});

test('false condition skips the step', async () => {
  const p = plan('Load orders, keep pending orders, count them, if count is above 5 notify me "Busy day"');
  const notes = [];
  assert.ok((await run(p, { notify: m => notes.push(m) })).ok);
  assert.strictEqual(notes.length, 0);
  p.steps.at(-1).when.right = '1';
  await run(p, { notify: m => notes.push(m) });
  assert.deepStrictEqual(notes, ['Busy day']);
});

test('weather condition uses the temperature', async () => {
  const p = plan('Get the weather in Amaravati, if temperature is above 30 notify me "Carry water"');
  const notes = [];
  const fetch = async () => ({ ok: true, json: async () => ({ current: { temperature_2m: 34, wind_speed_10m: 5, precipitation: 0 } }) });
  assert.ok((await run(p, { fetch, notify: m => notes.push(m) })).ok);
  assert.deepStrictEqual(notes, ['Carry water']);
});

test('retry recovers; too many failures stop, then resume', async () => {
  const p = plan('Check the flaky service then notify me "ok"');
  assert.ok((await run(p)).ok);
  p.steps[0].params.failures = 9;
  const r = await run(p);
  assert.strictEqual(r.failedAt, 0);
  p.steps[0].params.failures = 0;
  assert.ok((await run(p, { from: r.failedAt, outputs: r.outputs })).ok);
});

test('fallback and skip policies', async () => {
  const steps = [
    { id: 's1', action: 'flaky_service', params: { failures: 5 }, onError: 'fallback', fallback: 'cached' },
    { id: 's2', action: 'flaky_service', params: { failures: 5 }, onError: 'skip' },
    { id: 's3', action: 'notify', params: { message: '{{s2}}' } }
  ];
  const r = await run({ steps });
  assert.ok(r.ok);
  assert.strictEqual(r.outputs.s1, 'cached');
  assert.ok(!('s3' in r.outputs));
});

test('unsafe or invalid plans never run', async () => {
  for (const steps of [
    [{ id: 's1', action: 'shell', params: { cmd: 'rm -rf /' } }],
    [{ id: 's1', action: 'constructor', params: {} }],
    [{ id: 's1', action: 'count', params: { list: '{{s2}}' } }],
    [{ id: 's1', action: 'get_weather', params: { city: 'http://evil' } }]
  ]) {
    const r = await run({ steps });
    assert.ok(!r.ok && r.errors.length);
  }
});

test('references cannot reach object internals', async () => {
  const r = await run({ steps: [
    { id: 's1', action: 'load_data', params: { dataset: 'tasks' } },
    { id: 's2', action: 'notify', params: { message: '{{s1.constructor}}' } }
  ] });
  assert.strictEqual(r.failedAt, 1);
});

test('unrecognised parts are reported', () => {
  assert.deepStrictEqual(SB.ruleBasedPlan('delete all my files').unmatched, ['delete all my files']);
});
