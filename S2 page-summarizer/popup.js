const $ = id => document.getElementById(id);
const KEYS = { gemini: 'geminiKey', groq: 'groqKey' };
const NAMES = { gemini: 'Gemini', groq: 'Groq' };
const DEFAULTS = {
  aProvider: 'gemini', aModel: 'gemini-3.5-flash-lite',
  bProvider: 'groq', bModel: 'openai/gpt-oss-120b',
  geminiKey: '', groqKey: '', geminiModel: 'gemini-3.5-flash-lite', groqModel: 'openai/gpt-oss-120b', groqStrict: false
};
let S = Object.assign({}, DEFAULTS);
let last = null;

const save = o => { Object.assign(S, o); return chrome.storage.local.set(o); };
const fmt = d => d.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const secs = ms => (ms / 1000).toFixed(1) + 's';
function setStatus(msg, isErr) { $('status').textContent = msg; $('status').className = isErr ? 'err' : ''; }

// ---------- settings UI ----------
function cfgFor(k) {
  const provider = $(k + 'Provider').value;
  if (provider === 'none') return null;
  return { k, provider, model: $(k + 'Model').value.trim(), key: S[KEYS[provider]], strict: provider === 'groq' && $('strict').checked };
}
const modeOf = c => (c.provider === 'groq' && c.strict ? 'strict (no streaming)' : 'streaming');
const labelOf = c => `${NAMES[c.provider]} · ${c.model}${c.provider === 'groq' && c.strict ? ' (strict)' : ''}`;

function renderKeys() {
  ['gemini', 'groq'].forEach(p => {
    const key = S[KEYS[p]];
    $(p + 'Masked').textContent = key ? LLM.mask(key) : 'Not set';
    $(p + 'Clear').classList.toggle('hidden', !key);
  });
}
function renderSelection() {
  $('aProvider').value = S.aProvider; $('aModel').value = S.aModel;
  $('bProvider').value = S.bProvider; $('bModel').value = S.bModel;
  $('bModel').disabled = $('bFetch').disabled = S.bProvider === 'none';
  $('strictBox').classList.toggle('hidden', ![S.aProvider, S.bProvider].includes('groq'));
  $('strict').checked = !!S.groqStrict;
  const needs = [S.aProvider, S.bProvider].filter(p => KEYS[p]);
  $('keys').open = needs.some(p => !S[KEYS[p]]);   // open the key panel if a chosen provider has no key
}

function onProviderChange(k) {
  const p = $(k + 'Provider').value;
  const patch = { [k + 'Provider']: p };
  if (p !== 'none') patch[k + 'Model'] = S[p + 'Model'];
  Object.assign(S, patch);
  renderSelection();
  chrome.storage.local.set(patch);
}

// ---------- page extraction (runs inside the web page) ----------
function extractPage() {
  const meta = n => (document.querySelector(`meta[property="${n}"], meta[name="${n}"]`) || {}).content || '';
  const host = location.hostname.replace(/^www\./, '');
  const parts = host.split('.');
  const sld = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'].includes(parts[parts.length - 2]) && parts.length > 2
    ? parts[parts.length - 3] : (parts[parts.length - 2] || parts[0]);
  const fallbackName = sld ? sld.charAt(0).toUpperCase() + sld.slice(1) : host;
  const root = document.querySelector('article, main, [role="main"]') || document.body;
  let text = (root.innerText || '').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+/g, ' ').trim();
  if (text.length < 500 && document.body) text = (document.body.innerText || '').replace(/\s+/g, ' ').trim();
  return { siteName: (meta('og:site_name') || meta('application-name') || fallbackName).trim(), url: location.href, title: document.title || '', text: text.slice(0, 60000) };
}

// ---------- column rendering ----------
function resetCol(k, c) {
  $(k + 'Title').textContent = (k === 'a' ? 'Model A — ' : 'Model B — ') + labelOf(c);
  $(k + 'State').textContent = 'Waiting for reply…'; $(k + 'State').className = 'cstate';
  $(k + 'Topic').classList.add('hidden');
  $(k + 'Summary').textContent = ''; $(k + 'Summary').classList.add('live');
  $(k + 'Points').innerHTML = '';
  $(k + 'RawBox').classList.add('hidden');
}
function showError(k, msg, raw) {
  $(k + 'Summary').classList.remove('live');
  $(k + 'Summary').textContent = '';
  $(k + 'State').textContent = msg; $(k + 'State').className = 'cstate err';
  if (raw != null) { $(k + 'Raw').textContent = raw || '(empty)'; $(k + 'RawBox').classList.remove('hidden'); }
}
function showResult(k, d) {
  $(k + 'Summary').classList.remove('live');
  $(k + 'Summary').textContent = d.summary;
  $(k + 'Topic').textContent = d.topic; $(k + 'Topic').classList.remove('hidden');
  $(k + 'Points').innerHTML = '';
  d.key_points.forEach(p => { const li = document.createElement('li'); li.textContent = p; $(k + 'Points').appendChild(li); });
  $(k + 'State').textContent = 'Done'; $(k + 'State').className = 'cstate';
}

// One model, one page. Never throws: returns {k, c, res, err, done}.
async function runOne(k, c, page) {
  try {
    const res = await LLM.runSummary(c, page, {
      onText: t => { const s = LLM.partialSummary(t); if (s) { $(k + 'Summary').textContent = s; $(k + 'State').textContent = 'Streaming…'; } },
      onRetry: () => { $(k + 'Summary').textContent = ''; $(k + 'State').textContent = "Reply wasn't valid JSON — retrying once…"; }
    });
    const done = new Date();
    if (res.ok) showResult(k, res.data);
    else showError(k, "Didn't return valid JSON, even after one retry: " + res.error, res.raw);
    return { k, c, res, err: '', done };
  } catch (e) {
    showError(k, e.message);
    return { k, c, res: null, err: e.message, done: new Date() };
  }
}

const resultText = o => !o.res ? 'failed' : o.res.ok ? (o.res.firstTryValid ? 'valid' : 'valid after retry') : 'failed';

function renderComparison(outs) {
  const t = $('cmp'); t.innerHTML = '';
  const addRow = (cells, tag, cls) => {
    const tr = document.createElement('tr');
    cells.forEach((v, i) => { const e = document.createElement(tag); e.textContent = v; if (cls && cls[i]) e.className = cls[i]; tr.appendChild(e); });
    t.appendChild(tr);
  };
  addRow(['', ...outs.map(o => (o.k === 'a' ? 'Model A: ' : 'Model B: ') + labelOf(o.c))], 'th');
  addRow(['Result', ...outs.map(resultText)], 'td', ['', ...outs.map(o => { const r = resultText(o); return r === 'valid' ? 'ok' : r === 'failed' ? 'bad' : 'warn'; })]);
  addRow(['Time', ...outs.map(o => o.res ? secs(o.res.latencyMs) : '—')], 'td');
  addRow(['Attempts', ...outs.map(o => o.res ? String(o.res.attempts) : '—')], 'td');
  addRow(['Tokens in / out', ...outs.map(o => o.res ? `${o.res.usage.in} / ${o.res.usage.out}` : '—')], 'td');
  addRow(['Finished at', ...outs.map(o => fmt(o.done))], 'td');

  const good = outs.filter(o => o.res && o.res.ok);
  let line = '';
  if (outs.length === 2) {
    if (good.length === 2) {
      const [f, s] = good.slice().sort((x, y) => x.res.latencyMs - y.res.latencyMs);
      line = `Faster: ${labelOf(f.c)} by ${secs(s.res.latencyMs - f.res.latencyMs)}. Both returned valid JSON.`;
    } else if (good.length === 1) line = `Only ${labelOf(good[0].c)} returned a valid summary.`;
    else line = 'Neither model returned a valid summary.';
  }
  $('faster').textContent = line;
}

async function logRuns(page, requestedAt, outs) {
  try {
    const both = outs.length > 1;
    const entries = outs.map(o => ({
      type: both ? 'side-by-side' : 'summary',
      requested_at: LLM.isoLocal(requestedAt), completed_at: LLM.isoLocal(o.done),
      website: page.siteName, url: page.url, provider: o.c.provider, model: o.c.model, mode: modeOf(o.c),
      result: resultText(o), attempts: o.res ? o.res.attempts : '',
      latency_s: o.res ? (o.res.latencyMs / 1000).toFixed(1) : ((o.done - requestedAt) / 1000).toFixed(1),
      tokens_in: o.res ? o.res.usage.in : '', tokens_out: o.res ? o.res.usage.out : '',
      note: o.err || (o.res && !o.res.ok ? o.res.error : '') || (both ? 'compared with ' + labelOf(outs.find(x => x !== o).c) : '')
    }));
    $('rLog').textContent = RunLog.describe(await RunLog.add(entries));
  } catch (e) { $('rLog').textContent = 'Could not write the run log: ' + e.message; }
}

async function summarize() {
  const requestedAt = new Date();
  $('go').disabled = true;
  $('result').style.display = 'none';
  setStatus('Reading page…');
  try {
    const cfgs = ['a', 'b'].map(cfgFor).filter(Boolean);
    for (const c of cfgs) {
      if (!c.model) throw new Error(`Enter a model name for Model ${c.k.toUpperCase()}.`);
      if (!c.key) { $('keys').open = true; throw new Error(`Add your ${NAMES[c.provider]} API key first.`); }
    }
    if (cfgs.length === 2 && cfgs[0].provider === cfgs[1].provider && cfgs[0].model === cfgs[1].model)
      throw new Error('Model A and Model B are the same. Pick two different models to compare.');
    await save({
      aProvider: $('aProvider').value, aModel: $('aModel').value.trim(), bProvider: $('bProvider').value, bModel: $('bModel').value.trim() || S.bModel,
      groqStrict: $('strict').checked,
      ...Object.fromEntries(cfgs.map(c => [c.provider + 'Model', c.model]))
    });

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    let page;
    try {
      const r = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPage });
      page = r[0].result;
    } catch (_) {
      throw new Error("Can't read this page (browser-internal pages, the Web Store and some PDFs are blocked).");
    }
    if (!page || !page.text) throw new Error('No readable text found on this page.');

    $('rSite').textContent = page.siteName;
    $('rUrl').textContent = page.url;
    $('rReq').textContent = fmt(requestedAt);
    $('colA').classList.toggle('hidden', !cfgs.find(c => c.k === 'a'));
    $('colB').classList.toggle('hidden', !cfgs.find(c => c.k === 'b'));
    cfgs.forEach(c => resetCol(c.k, c));
    $('cmp').innerHTML = ''; $('faster').textContent = ''; $('rLog').textContent = '';
    $('copy').classList.add('hidden'); $('download').classList.add('hidden');
    $('result').style.display = 'block';
    setStatus(cfgs.length === 2 ? 'Both models are working on this page…' : `Asking ${labelOf(cfgs[0])}…`);

    // Both models run at the same time on the same page text.
    const outs = await Promise.all(cfgs.map(c => runOne(c.k, c, page)));
    setStatus('');
    renderComparison(outs);

    last = {
      website_name: page.siteName, url: page.url, requested_at: LLM.isoLocal(requestedAt),
      results: outs.map(o => ({
        provider: o.c.provider, model: o.c.model, mode: modeOf(o.c), completed_at: LLM.isoLocal(o.done),
        result: resultText(o), attempts: o.res ? o.res.attempts : null, latency_ms: o.res ? o.res.latencyMs : null,
        tokens_in: o.res ? o.res.usage.in : null, tokens_out: o.res ? o.res.usage.out : null,
        topic: o.res && o.res.ok ? o.res.data.topic : null, summary: o.res && o.res.ok ? o.res.data.summary : null,
        key_points: o.res && o.res.ok ? o.res.data.key_points : null, error: o.err || (o.res && !o.res.ok ? o.res.error : null)
      }))
    };
    $('copy').classList.remove('hidden'); $('download').classList.remove('hidden');
    await logRuns(page, requestedAt, outs);
  } catch (e) {
    ['a', 'b'].forEach(k => $(k + 'Summary').classList.remove('live'));
    setStatus(e.message, true);
  } finally {
    $('go').disabled = false;
  }
}

// ---------- events ----------
['gemini', 'groq'].forEach(p => {
  $(p + 'Save').onclick = async () => {
    const v = $(p + 'Input').value.trim();
    if (!v) return setStatus('Paste a key first.', true);
    await save({ [KEYS[p]]: v }); $(p + 'Input').value = ''; renderKeys(); renderSelection(); setStatus(NAMES[p] + ' key saved.');
  };
  $(p + 'Clear').onclick = async () => { await save({ [KEYS[p]]: '' }); renderKeys(); renderSelection(); setStatus(NAMES[p] + ' key removed.'); };
});
$('aProvider').onchange = () => onProviderChange('a');
$('bProvider').onchange = () => onProviderChange('b');
$('strict').onchange = () => save({ groqStrict: $('strict').checked });
['a', 'b'].forEach(k => {
  $(k + 'Fetch').onclick = async () => {
    try {
      const c = cfgFor(k);
      if (!c) return;
      if (!c.key) return setStatus(`Save your ${NAMES[c.provider]} API key first.`, true);
      setStatus('Fetching models…');
      const names = await LLM.listModels(c);
      $(k + 'Models').innerHTML = names.map(n => `<option value="${n.replace(/"/g, '&quot;')}">`).join('');
      setStatus(`${names.length} ${NAMES[c.provider]} models found. Click the Model box to pick one.`);
    } catch (e) { setStatus(e.message, true); }
  };
});
$('go').onclick = summarize;
$('logBtn').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('log.html') });
$('copy').onclick = async () => {
  const text = `${last.website_name} (${last.url})\nAsked: ${last.requested_at}\n\n` + last.results.map(r =>
    `== ${NAMES[r.provider]} · ${r.model} (${r.result}, ${r.latency_ms == null ? '-' : (r.latency_ms / 1000).toFixed(1) + 's'}) ==\n` +
    (r.summary ? `Topic: ${r.topic}\n${r.summary}\n` + r.key_points.map(p => '- ' + p).join('\n') : 'No valid summary: ' + r.error)).join('\n\n');
  await navigator.clipboard.writeText(text);
  setStatus('Copied ✓');
};
$('download').onclick = () => {
  const blob = new Blob([JSON.stringify(last, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `summary-${last.website_name.replace(/[^\w-]+/g, '_')}-${last.requested_at.slice(0, 19).replace(/[:T]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};

(async function init() {
  const stored = await chrome.storage.local.get(null);
  S = Object.assign({}, DEFAULTS, stored);
  if (!KEYS[S.aProvider]) S.aProvider = DEFAULTS.aProvider;
  if (!KEYS[S.bProvider] && S.bProvider !== 'none') S.bProvider = DEFAULTS.bProvider;
  if (stored.geminiModel && !stored.aModel && S.aProvider === 'gemini') S.aModel = stored.geminiModel;   // migrate older versions
  if (stored.groqModel && !stored.bModel && S.bProvider === 'groq') S.bModel = stored.groqModel;
  renderKeys(); renderSelection();
})();
