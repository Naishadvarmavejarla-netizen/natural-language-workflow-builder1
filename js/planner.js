/* Turns a sentence into a plan. Built-in rules work offline; Gemini is optional. */
(function (root) {
  'use strict';
  const SB = root.Signalbox;
  const OPWORDS = [
    ['>=', 'at least|>='], ['<=', 'at most|<='],
    ['>', 'above|over|greater than|more than|exceeds|>'], ['<', 'below|under|less than|fewer than|<'],
    ['!=', 'is not|!='], ['contains', 'contains|containing'], ['==', 'equals|equal to|is|==|=']
  ];
  const OPRE = OPWORDS.map(o => o[1]).join('|');
  const opOf = w => OPWORDS.find(([, re]) => new RegExp(`^(?:${re})$`, 'i').test(w.trim()))[0];
  const COLUMNS = ['name', 'branch', 'marks', 'attendance', 'id', 'customer', 'amount', 'status', 'title', 'priority', 'hours'];
  const VALUES = { pending: 'status', shipped: 'status', cancelled: 'status', open: 'status', done: 'status' };

  function ruleBasedPlan(request) {
    const quotes = [];
    const text = String(request).replace(/"([^"]*)"|“([^”]*)”/g, (_, a, b) => `§${quotes.push(a ?? b) - 1}§`);
    const guarded = text.replace(/(\b(?:summari[sz]e|shorten)\b[^:§\n]*:\s*)([\s\S]+?)(?=$|,?\s*\bthen\b|,?\s*\band\s+(?:notify|alert|tell|save|export|download)\b)/i,
      (_, head, body) => `${head}§${quotes.push(body) - 1}§`);
    const unq = s => s.replace(/§(\d+)§/g, (_, i) => quotes[+i]).trim();

    const parts = guarded.split(/\s*(?:[;\n]|\.(?=\s|$)|,?\s*\bthen\b|,\s*(?:and\s+)?|\band\b(?=\s+(?:sort|count|save|export|download|notify|alert|tell|make|create|write|filter|keep|calculate|find|get|load|check|call|show)\b))\s*/i).filter(p => p.trim());
    for (let i = 0; i < parts.length - 1; i++) {
      if (/^if\b/i.test(parts[i]) && !/\b(notify|alert|tell|save|export|download|make|create|write)\b/i.test(parts[i])) {
        parts.splice(i, 2, `${parts[i]} ${parts[i + 1]}`);
      }
    }

    const steps = [], unmatched = [];
    let list = null, last = null, value = null, weather = null;
    const add = (action, params, extra) => {
      const id = `s${steps.length + 1}`;
      steps.push({ id, action, params, onError: 'stop', ...extra });
      const type = SB.ACTIONS[action].output;
      last = `{{${id}}}`;
      if (type === 'list') list = last;
      if (type === 'number') value = last;
      return id;
    };

    for (const raw of parts) {
      let clause = raw.trim().replace(/^(?:and|also|please|finally|next)\s+/i, '');
      const before = steps.length;

      let when;
      const cond = clause.match(new RegExp(`^if\\s+(?:the\\s+)?([\\w ]+?)\\s+(?:is\\s+)?(${OPRE})\\s+([\\w.]+)\\s+(.*)$`, 'i'))
        || clause.match(new RegExp(`^(.*?)\\s+if\\s+(?:the\\s+)?([\\w ]+?)\\s+(?:is\\s+)?(${OPRE})\\s+([\\w.]+)$`, 'i'));
      if (cond) {
        const trailing = !/^if\b/i.test(clause);
        const [subject, op, right] = trailing ? [cond[2], cond[3], cond[4]] : [cond[1], cond[2], cond[3]];
        clause = trailing ? cond[1] : cond[4];
        const key = subject.trim().split(/\s+/).pop().toLowerCase();
        const left = weather && ['temperature', 'wind', 'rain'].includes(key) ? `{{${weather}.${key}}}` : value || last;
        if (left) when = { left, op: opOf(op), right: unq(right) };
      }
      const extra = when ? { when } : {};
      let m;

      if (/\b(notify|alert|remind|tell)\b/i.test(clause)) {
        const msg = unq(clause.replace(/^.*?\b(?:notify|alert|remind|tell)\b\s*(?:me|us|the team)?\s*(?:that|to|with|saying)?\s*/i, ''));
        add('notify', { message: msg || (last ? `Result: ${last}` : 'Done') }, extra);
      } else if (/\b(save|export|download)\b/i.test(clause)) {
        const format = (clause.match(/\b(csv|json|txt)\b/i)?.[1] || 'txt').toLowerCase();
        add('save_file', { name: 'result', format, content: (format === 'csv' ? list : last) || '' }, extra);
      } else if (/\breport\b/i.test(clause)) {
        const title = unq(clause.match(/(?:titled|called|named)\s+(.+)$/i)?.[1] || 'Report');
        add('make_report', { title, data: last || '' }, extra);
      } else if ((m = clause.match(/\b(?:summari[sz]e|shorten)\b[^§]*§(\d+)§/i))) {
        add('summarize', { text: quotes[+m[1]].trim(), sentences: 2 }, extra);
      } else if (/\b(flaky|unreliable|test) service\b/i.test(clause)) {
        add('flaky_service', { failures: 2 }, { ...extra, onError: 'retry', retries: 2 });
      } else if ((m = clause.match(/\bweather\b(?:\s+(?:in|for|of|at)\s+([a-z]+))?/i))) {
        const city = (m[1] || 'amaravati').toLowerCase().replace('bangalore', 'bengaluru');
        weather = add('get_weather', { city }, { ...extra, onError: 'retry', retries: 2 });
      } else {
        const data = clause.match(/\b(students?|orders?|tasks?)\b/i);
        const loading = data && (!list || /\b(load|get|fetch|read|open)\b/i.test(clause));
        if (loading) add('load_data', { dataset: data[1].toLowerCase().replace(/s?$/, 's') }, extra);
        if (list) {
          const cmp = clause.match(new RegExp(`\\b(${COLUMNS.join('|')})\\s+(?:is\\s+)?(${OPRE})\\s+([\\w§]+)`, 'i'));
          const word = clause.match(/\b(pending|shipped|cancelled|open|done)\b/i);
          const prio = clause.match(/\b(high|medium|low)[ -]priority\b/i);
          if (cmp) add('filter', { list, field: cmp[1].toLowerCase(), op: opOf(cmp[2]), value: unq(cmp[3]) }, extra);
          if (prio) add('filter', { list, field: 'priority', op: '==', value: prio[1].toLowerCase() }, extra);
          if (word && !cmp) add('filter', { list, field: VALUES[word[1].toLowerCase()], op: '==', value: word[1].toLowerCase() }, extra);
          const column = clause.match(new RegExp(`\\b(?:by|of|the)\\s+(${COLUMNS.join('|')})\\b`, 'i'))?.[1].toLowerCase()
            || clause.match(/\b(marks|attendance|amount|hours)\b/i)?.[1].toLowerCase();
          const top = clause.match(/\btop\s+(\d+)\b/i);
          if ((top || /\b(sort|order|rank)\b/i.test(clause)) && (column || top)) {
            const source = steps.find(s => s.action === 'load_data')?.params.dataset;
            const field = column || { students: 'marks', orders: 'amount', tasks: 'hours' }[source] || 'marks';
            const asc = /\b(ascending|lowest|smallest)\b/i.test(clause) || (!top && !/\b(descending|highest|largest)\b/i.test(clause) && /\b(name|title|customer)\b/i.test(clause));
            add('sort', { list, field, order: asc ? 'ascending' : 'descending' }, extra);
            if (top) add('limit', { list, count: +top[1] }, extra);
          } else if ((m = clause.match(/\b(average|mean|total|sum|highest|maximum|lowest|minimum)\b/i)) && column) {
            const fn = { average: 'average', mean: 'average', total: 'sum', sum: 'sum', highest: 'max', maximum: 'max', lowest: 'min', minimum: 'min' }[m[1].toLowerCase()];
            add('aggregate', { list, field: column, fn }, extra);
          } else if (/\b(count|how many|number of)\b/i.test(clause)) {
            add('count', { list }, extra);
          }
        }
      }
      if (steps.length === before) unmatched.push(unq(raw));
    }
    return { plan: { steps }, unmatched };
  }

  function catalog() {
    return Object.entries(SB.ACTIONS).map(([name, a]) => {
      const params = Object.entries(a.params).map(([k, s]) => `${k}:${s.type}${s.values ? `(${s.values.join('|')})` : ''}`).join(', ');
      return `${name}(${params}) -> ${a.output}`;
    }).join('\n');
  }

  async function geminiPlan(request, { key, model, fetchImpl }) {
    const system = `Convert the user's request into JSON: {"steps":[{"id":"s1","action":"...","params":{},"when":{"left":"{{s1}}","op":">","right":"3"},"onError":"stop|skip|retry|fallback","retries":2,"fallback":""}]}.
"when" is optional. Condition operators: ${SB.OPS.join(' ')}.
Use an earlier step's output with "{{s1}}" or "{{s1.temperature}}".
Use ONLY these actions:\n${catalog()}
Sample datasets and columns: ${Object.entries(SB.DATASETS).map(([k, v]) => `${k}(${Object.keys(v[0])})`).join('; ')}.
If the request needs anything else, return {"steps":[]}.`;
    const res = await (fetchImpl || root.fetch)(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: request }] }],
        generationConfig: { responseMimeType: 'application/json' }
      })
    });
    if (!res.ok) throw new Error(`Gemini returned HTTP ${res.status}. Check the key and model name.`);
    const body = await res.json();
    const out = body.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
    let plan;
    try { plan = JSON.parse(out); } catch { throw new Error('Gemini did not return a readable plan.'); }
    if (!Array.isArray(plan?.steps)) throw new Error('Gemini did not return a list of steps.');
    return { plan, unmatched: [] };
  }

  Object.assign(SB, { ruleBasedPlan, geminiPlan });
})(typeof globalThis !== 'undefined' ? globalThis : this);
