/* The only things a workflow can do. There is no eval, no shell, no free-form URL. */
(function (root) {
  'use strict';

  const DATASETS = {
    students: [
      { name: 'Asha', branch: 'CSE', marks: 91, attendance: 88 },
      { name: 'Ravi', branch: 'ECE', marks: 67, attendance: 72 },
      { name: 'Meena', branch: 'CSE', marks: 84, attendance: 95 },
      { name: 'Imran', branch: 'MECH', marks: 58, attendance: 64 },
      { name: 'Kiran', branch: 'ECE', marks: 78, attendance: 81 }
    ],
    orders: [
      { id: 101, customer: 'Divya', amount: 1250, status: 'pending' },
      { id: 102, customer: 'Arjun', amount: 430, status: 'shipped' },
      { id: 103, customer: 'Sneha', amount: 2890, status: 'pending' },
      { id: 104, customer: 'Vikram', amount: 760, status: 'cancelled' }
    ],
    tasks: [
      { title: 'Fix login bug', priority: 'high', status: 'open', hours: 3 },
      { title: 'Write docs', priority: 'low', status: 'open', hours: 2 },
      { title: 'Review pull request', priority: 'high', status: 'done', hours: 1 },
      { title: 'Design poster', priority: 'medium', status: 'open', hours: 4 }
    ]
  };

  const CITIES = {
    amaravati: [16.51, 80.52], vijayawada: [16.51, 80.65], hyderabad: [17.39, 78.49],
    bengaluru: [12.97, 77.59], chennai: [13.08, 80.27], mumbai: [19.08, 72.88], delhi: [28.61, 77.21]
  };

  const OPS = ['>', '>=', '<', '<=', '==', '!=', 'contains', 'is_empty', 'not_empty'];

  function compare(left, op, right) {
    const empty = left === '' || left === null || left === undefined || (Array.isArray(left) && left.length === 0);
    if (op === 'is_empty') return empty;
    if (op === 'not_empty') return !empty;
    if (op === 'contains') return String(left).toLowerCase().includes(String(right).toLowerCase());
    const numeric = String(left).trim() !== '' && String(right).trim() !== '' && !isNaN(+left) && !isNaN(+right);
    if (op === '==') return numeric ? +left === +right : String(left).toLowerCase() === String(right).toLowerCase();
    if (op === '!=') return !compare(left, '==', right);
    if (!numeric) throw new Error(`Cannot compare "${left}" ${op} "${right}": both sides must be numbers.`);
    return { '>': +left > +right, '>=': +left >= +right, '<': +left < +right, '<=': +left <= +right }[op];
  }

  function field(row, name) {
    if (!row || !Object.prototype.hasOwnProperty.call(row, name)) {
      throw new Error(`Field "${name}" does not exist. Available: ${Object.keys(row || {}).join(', ')}.`);
    }
    return row[name];
  }

  function toCsv(rows) {
    if (!Array.isArray(rows) || !rows.length) return '';
    const keys = Object.keys(rows[0]);
    const cell = v => {
      let s = String(v ?? '');
      if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula injection
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [keys.map(cell).join(','), ...rows.map(r => keys.map(k => cell(r[k])).join(','))].join('\n');
  }

  function toText(data) {
    if (Array.isArray(data)) {
      if (!data.length) return '(no rows)';
      return data.map(r => (r && typeof r === 'object')
        ? '- ' + Object.entries(r).map(([k, v]) => `${k}: ${v}`).join(', ')
        : '- ' + r).join('\n');
    }
    if (data && typeof data === 'object') return Object.entries(data).map(([k, v]) => `${k}: ${v}`).join('\n');
    return String(data);
  }

  const S = (extra) => Object.assign({ type: 'string', required: true, max: 5000 }, extra);
  const N = (extra) => Object.assign({ type: 'number', required: true }, extra);
  const E = (values, def) => ({ type: 'enum', values, required: true, default: def });
  const LIST = { type: 'list', required: true, default: '' };

  const ACTIONS = {
    load_data: {
      label: 'Load sample data', output: 'list',
      params: { dataset: E(Object.keys(DATASETS), 'students') },
      run: p => DATASETS[p.dataset].map(r => ({ ...r }))
    },
    parse_csv: {
      label: 'Read pasted CSV', output: 'list',
      params: { csv: S({ multiline: true, default: 'name,score\nA,10\nB,20' }) },
      run: p => {
        const lines = p.csv.trim().split(/\r?\n/);
        const heads = lines.shift().split(',').map(h => h.trim());
        if (heads.some(h => !h || ['__proto__', 'constructor', 'prototype'].includes(h))) throw new Error('CSV has an empty or reserved column name.');
        return lines.map((line, i) => {
          const cells = line.split(',').map(c => c.trim());
          if (cells.length !== heads.length) throw new Error(`CSV row ${i + 2} has ${cells.length} values, expected ${heads.length}.`);
          return Object.fromEntries(heads.map((h, j) => [h, cells[j] !== '' && !isNaN(+cells[j]) ? +cells[j] : cells[j]]));
        });
      }
    },
    get_weather: {
      label: 'Get current weather', output: 'object',
      params: { city: E(Object.keys(CITIES), 'amaravati') },
      run: async (p, ctx) => {
        const [lat, lon] = CITIES[p.city];
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 8000);
        try {
          const res = await ctx.fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,wind_speed_10m,precipitation`, { signal: abort.signal });
          if (!res.ok) throw new Error(`Weather service returned HTTP ${res.status}.`);
          const c = (await res.json()).current;
          if (!c || typeof c.temperature_2m !== 'number') throw new Error('Weather service sent an unexpected response.');
          return { city: p.city, temperature: c.temperature_2m, wind: c.wind_speed_10m, rain: c.precipitation };
        } finally { clearTimeout(timer); }
      }
    },
    filter: {
      label: 'Filter rows', output: 'list',
      params: { list: LIST, field: S({ default: 'marks' }), op: E(OPS, '>'), value: S({ required: false, default: '80' }) },
      run: p => p.list.filter(r => compare(field(r, p.field), p.op, p.value))
    },
    sort: {
      label: 'Sort rows', output: 'list',
      params: { list: LIST, field: S({ default: 'marks' }), order: E(['ascending', 'descending'], 'descending') },
      run: p => {
        const dir = p.order === 'ascending' ? 1 : -1;
        return [...p.list].sort((a, b) => {
          const x = field(a, p.field), y = field(b, p.field);
          return dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)));
        });
      }
    },
    limit: {
      label: 'Keep first N rows', output: 'list',
      params: { list: LIST, count: N({ min: 1, max: 1000, default: 3 }) },
      run: p => p.list.slice(0, p.count)
    },
    count: {
      label: 'Count rows', output: 'number',
      params: { list: LIST },
      run: p => p.list.length
    },
    aggregate: {
      label: 'Calculate over a column', output: 'number',
      params: { list: LIST, field: S({ default: 'marks' }), fn: E(['sum', 'average', 'min', 'max'], 'average') },
      run: p => {
        if (!p.list.length) throw new Error('There are no rows to calculate over.');
        const nums = p.list.map(r => {
          const v = field(r, p.field);
          if (typeof v !== 'number') throw new Error(`Field "${p.field}" holds a non-number: "${v}".`);
          return v;
        });
        if (p.fn === 'min') return Math.min(...nums);
        if (p.fn === 'max') return Math.max(...nums);
        const sum = nums.reduce((a, b) => a + b, 0);
        return p.fn === 'sum' ? sum : Math.round(sum / nums.length * 100) / 100;
      }
    },
    make_report: {
      label: 'Write a report', output: 'string',
      params: { title: S({ max: 200, default: 'Report' }), data: { type: 'any', required: true, default: '' } },
      run: p => `${p.title}\n${'='.repeat(p.title.length)}\n${toText(p.data)}`
    },
    summarize: {
      label: 'Shorten text', output: 'string',
      params: { text: S({ multiline: true, default: '' }), sentences: N({ min: 1, max: 10, default: 2 }) },
      run: p => (p.text.match(/[^.!?]+[.!?]*/g) || []).slice(0, p.sentences).join('').trim()
    },
    notify: {
      label: 'Show a notification', output: 'string',
      params: { message: S({ max: 1000, default: 'Done' }) },
      run: (p, ctx) => { ctx.notify(p.message); return p.message; }
    },
    save_file: {
      label: 'Prepare a file download', output: 'object',
      params: { name: S({ max: 60, default: 'result' }), format: E(['txt', 'csv', 'json'], 'txt'), content: { type: 'any', required: true, default: '' } },
      run: (p, ctx) => {
        const name = `${p.name.replace(/[^\w-]+/g, '_')}.${p.format}`;
        if (p.format === 'csv' && !Array.isArray(p.content)) throw new Error('CSV files need a list of rows as content.');
        const body = p.format === 'json' ? JSON.stringify(p.content, null, 2) : p.format === 'csv' ? toCsv(p.content) : toText(p.content);
        ctx.file({ name, body });
        return { file: name, characters: body.length };
      }
    },
    flaky_service: {
      label: 'Unreliable test service', output: 'string',
      params: { failures: N({ min: 0, max: 10, default: 2 }) },
      run: (p, ctx) => {
        if (ctx.attempt <= p.failures) throw new Error(`Test service did not respond (attempt ${ctx.attempt}).`);
        return 'Service responded';
      }
    }
  };

  root.Signalbox = Object.assign(root.Signalbox || {}, { ACTIONS, DATASETS, CITIES, OPS, compare, toCsv, toText });
})(typeof globalThis !== 'undefined' ? globalThis : this);
