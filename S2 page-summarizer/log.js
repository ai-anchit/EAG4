// Run log: every run is appended to a table. The log lives in extension storage (source of truth) and is
// mirrored to files: into a folder the user connected once (File System Access API), otherwise into
// Downloads/page-summarizer/ (same filename each time, overwritten). Shared by popup, comparison and log pages.
(function (root) {
  'use strict';
  const KEY = 'runLog', MAX = 2000;
  const FILES = { md: 'run-log.md', csv: 'run-log.csv' };

  const COLS = [
    ['#', null], ['Asked at', 'requested_at'], ['Finished at', 'completed_at'], ['Type', 'type'], ['Website', 'website'],
    ['URL', 'url'], ['Provider', 'provider'], ['Model', 'model'], ['Mode', 'mode'], ['Result', 'result'],
    ['Attempts', 'attempts'], ['Latency (s)', 'latency_s'], ['Tokens in / out', 'tokens'], ['Note', 'note']
  ];
  const cell = (e, k, i) => k === null ? i + 1 : k === 'tokens' ? `${e.tokens_in ?? ''} / ${e.tokens_out ?? ''}` : (e[k] ?? '');
  const mdEsc = s => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const csvQ = s => '"' + String(s).replace(/"/g, '""') + '"';

  function toMarkdown(entries) {
    const head = COLS.map(c => c[0]);
    const rows = entries.map((e, i) => `| ${COLS.map(([, k]) => mdEsc(cell(e, k, i))).join(' | ')} |`);
    return '# Page Summarizer run log\n\nOne row per run, oldest first. Compare models by Provider / Model, Result, Latency and Tokens.\n\n' +
      `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.join('\n')}\n`;
  }
  function toCSV(entries) {
    return [COLS.map(c => csvQ(c[0])).join(','), ...entries.map((e, i) => COLS.map(([, k]) => csvQ(cell(e, k, i))).join(','))].join('\n') + '\n';
  }

  // ---- folder handle persistence (IndexedDB; handles are structured-cloneable) ----
  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('page-summarizer', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  const idbStore = {
    async get() {
      if (typeof indexedDB === 'undefined') return null;
      const db = await openDB();
      return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get('dir'); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); });
    },
    async set(h) {
      const db = await openDB();
      return new Promise((res, rej) => {
        const os = db.transaction('kv', 'readwrite').objectStore('kv');
        const q = h ? os.put(h, 'dir') : os.delete('dir');
        q.onsuccess = () => res(); q.onerror = () => rej(q.error);
      });
    }
  };
  const RunLog = { _store: idbStore };

  async function load() { const o = await chrome.storage.local.get(KEY); return o[KEY] || []; }

  async function writeToFolder(files) {
    let h; try { h = await RunLog._store.get(); } catch (_) { h = null; }
    if (!h) return { ok: false, reason: 'no-folder' };
    try {
      if ((await h.queryPermission({ mode: 'readwrite' })) !== 'granted') return { ok: false, reason: 'permission', folder: h.name };
      for (const f of files) {
        const fh = await h.getFileHandle(f.name, { create: true });
        const w = await fh.createWritable(); await w.write(f.text); await w.close();
      }
      return { ok: true, folder: h.name };
    } catch (e) { return { ok: false, reason: 'error: ' + e.message, folder: h.name }; }
  }

  async function viaDownloads(f) {
    try {
      await chrome.downloads.download({
        url: 'data:text/plain;charset=utf-8,' + encodeURIComponent(f.text),
        filename: 'page-summarizer/' + f.name, conflictAction: 'overwrite', saveAs: false
      });
      return { ok: true };
    } catch (e) { return { ok: false, reason: e.message }; }
  }

  // files: [{name, text, folderOnly?}] -> {where, via, folderIssue?, error?}
  async function saveFiles(files) {
    const folder = await writeToFolder(files);
    if (folder.ok) return { where: `your folder "${folder.folder}"`, via: 'folder' };
    let n = 0, err = null;
    for (const f of files) { if (f.folderOnly) continue; const r = await viaDownloads(f); if (r.ok) n++; else err = r.reason; }
    return n ? { where: 'Downloads/page-summarizer/', via: 'downloads', folderIssue: folder.reason }
             : { where: null, error: err || folder.reason };
  }

  // entries: [{...}], extra: more files to write this time (e.g. a comparison report)
  async function add(entries, extra) {
    const all = (await load()).concat(entries);
    while (all.length > MAX) all.shift();
    await chrome.storage.local.set({ [KEY]: all });
    return saveFiles([{ name: FILES.md, text: toMarkdown(all) }, { name: FILES.csv, text: toCSV(all), folderOnly: true }].concat(extra || []));
  }

  const describe = r => !r ? '' :
    r.where ? `Logged to ${r.where}${r.via === 'folder' ? '' : FILES.md}` +
              (r.via === 'downloads' && r.folderIssue === 'permission' ? ' (your folder needs re-authorizing on the Run log page)' : '')
            : 'Run saved in the extension log, but the file could not be written: ' + r.error;

  // ---- folder connection (call from a page with a user gesture, e.g. the Run log page) ----
  async function folderStatus() {
    let h; try { h = await RunLog._store.get(); } catch (_) { h = null; }
    if (!h) return { connected: false };
    let permission = 'prompt'; try { permission = await h.queryPermission({ mode: 'readwrite' }); } catch (_) {}
    return { connected: true, name: h.name, permission };
  }
  async function chooseFolder() {
    const h = await root.showDirectoryPicker({ mode: 'readwrite' });
    await RunLog._store.set(h);
    return h;
  }
  async function reauthorize() {
    const h = await RunLog._store.get(); if (!h) throw new Error('No folder connected.');
    return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
  }
  const disconnect = () => RunLog._store.set(null);
  const clear = () => chrome.storage.local.set({ [KEY]: [] });

  Object.assign(RunLog, { FILES, COLS, toMarkdown, toCSV, load, add, saveFiles, describe, folderStatus, chooseFolder, reauthorize, disconnect, clear });
  root.RunLog = RunLog;
})(typeof window !== 'undefined' ? window : globalThis);
