const $ = id => document.getElementById(id);
let clearArmed = false;
const msg = (t, err) => { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; };

async function refresh() {
  const st = await RunLog.folderStatus();
  $('reauth').classList.toggle('hidden', !(st.connected && st.permission !== 'granted'));
  $('disconnect').classList.toggle('hidden', !st.connected);
  if (!st.connected) {
    $('folder').textContent = 'No folder connected. Each run saves run-log.md to Downloads/page-summarizer/ (same file, overwritten).';
    $('folderNote').textContent = 'Click "Choose folder…" and pick your page-summarizer folder to save run-log.md and run-log.csv there instead.';
  } else if (st.permission === 'granted') {
    $('folder').textContent = `Connected to folder "${st.name}". run-log.md and run-log.csv are updated after every run.`;
    $('folderNote').textContent = '';
  } else {
    $('folder').textContent = `Folder "${st.name}" is connected, but Chrome needs you to allow access again.`;
    $('folderNote').textContent = 'Until you click "Re-authorize folder", runs are saved to Downloads/page-summarizer/ instead.';
  }
  const entries = await RunLog.load();
  const t = $('tbl'); t.innerHTML = '';
  const hr = document.createElement('tr');
  RunLog.COLS.forEach(c => { const th = document.createElement('th'); th.textContent = c[0]; hr.appendChild(th); });
  t.appendChild(hr);
  entries.forEach((e, i) => {
    const tr = document.createElement('tr');
    RunLog.COLS.forEach(([, k]) => {
      const td = document.createElement('td');
      td.textContent = k === null ? i + 1 : k === 'tokens' ? `${e.tokens_in ?? ''} / ${e.tokens_out ?? ''}` : (e[k] ?? '');
      td.title = td.textContent;
      if (k === 'result') td.className = /^failed/.test(e.result) ? 'bad' : /retry/.test(e.result) ? 'warn' : '';
      tr.appendChild(td);
    });
    t.appendChild(tr);
  });
  if (!entries.length) { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = RunLog.COLS.length; td.textContent = 'No runs yet.'; tr.appendChild(td); t.appendChild(tr); }
  $('clear').textContent = 'Clear log'; clearArmed = false;
  return entries;
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

$('choose').onclick = async () => {
  try { const h = await RunLog.chooseFolder(); msg(`Connected to "${h.name}".`); await refresh(); await saveNow(); }
  catch (e) { if (e.name !== 'AbortError') msg(e.message, true); }
};
$('reauth').onclick = async () => {
  try { msg((await RunLog.reauthorize()) ? 'Access restored.' : 'Access was not granted.', false); await refresh(); await saveNow(); }
  catch (e) { msg(e.message, true); }
};
$('disconnect').onclick = async () => { await RunLog.disconnect(); msg('Folder disconnected.'); refresh(); };
async function saveNow() {
  const r = await RunLog.add([]);
  msg(r.where ? RunLog.describe(r) : RunLog.describe(r), !r.where);
}
$('writeNow').onclick = saveNow;
$('dlMd').onclick = async () => download('run-log.md', RunLog.toMarkdown(await RunLog.load()), 'text/markdown');
$('dlCsv').onclick = async () => download('run-log.csv', RunLog.toCSV(await RunLog.load()), 'text/csv');
$('clear').onclick = async () => {
  if (!clearArmed) { clearArmed = true; $('clear').textContent = 'Click again to confirm'; return; }
  await RunLog.clear(); msg('Log cleared (files already saved are not deleted).'); refresh();
};
refresh();
