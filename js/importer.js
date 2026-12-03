// Кабинет учителя → «Загрузка материалов»: учебники с компьютера и USB-флешки с ИИ-сортировкой.
// На Коробке файлы уходят на сервер потоком (прогресс загрузки + прогресс чтения страниц по SSE).
// Без Коробки небольшие TXT/MD разбираются прямо в браузере и сохраняются на этом устройстве.
import { t as T, formatGrade, gradeNum, stripGrade } from './i18n.js';
import { icon, subjectCover } from './illustrations.js';

const SUBJECTS = ['history', 'physics', 'algebra', 'geometry', 'biology', 'chemistry', 'geography'];
const EXTS = ['.pdf', '.docx', '.txt', '.md', '.markdown', '.json', '.html', '.htm'];
const MAX = 300 * 1024 * 1024;
const LOCAL_KEY = 'imported-docs';
let ctx;
const st = { jobs: [], uploads: {}, usb: null, usbBusy: false, es: null, edits: {}, msg: '' };

export function initImporter(c) { ctx = c; }

const subjName = (id) => T(`subj.${id}`);
const ext = (name) => (name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
const fmtSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);

/** Темы, загруженные учителем: с Коробки или из памяти этого браузера. */
export async function importedDocs(S) {
  if (S.server) {
    try { return await ctx.getJSON('api/library/imported'); } catch { return []; }
  }
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || []; } catch { return []; }
}

// ---------- отрисовка ----------
export function importerTab() {
  const S = ctx.S;
  connect();
  const jobs = st.jobs.filter((j) => j.status !== 'discarded');
  return `
  <section class="step importer">
    <h2>${icon('upload', 24)} ${T('imp.title')}</h2>
    <p class="muted">${T('imp.lead')}</p>
    ${S.server ? '' : `<div class="info">${T('imp.needBox')}</div>`}
    <div class="dropzone" id="dropzone" tabindex="0" role="button" aria-describedby="drop-hint">
      <span class="dz-ico">${icon('upload', 40)}</span>
      <strong>${T('imp.drop')}</strong>
      <span class="muted small" id="drop-hint">PDF · DOCX · TXT · MD · JSON · HTML — ≤ 300 МБ</span>
      <div class="row dz-buttons">
        <label class="btn primary">${T('imp.choose')}<input type="file" id="imp-files" multiple accept="${S.server ? EXTS.join(',') : '.txt,.md,.markdown'}" hidden></label>
        ${S.server ? `<label class="btn">${T('imp.chooseDir')}<input type="file" id="imp-dir" webkitdirectory multiple hidden></label>` : ''}
        ${S.server ? `<button type="button" class="btn usb-btn" data-imp="usb" ${st.usbBusy ? 'disabled' : ''}>${icon('usb', 20)} ${T('imp.usb')}</button>` : ''}
      </div>
    </div>
    <div id="imp-msg" role="status" class="muted small">${st.msg}</div>
    ${usbHTML()}
    <div id="imp-jobs" class="imp-jobs" aria-live="polite">${jobs.map(jobHTML).join('')}</div>
  </section>
  ${libraryListHTML()}`;
}

// ---------- загруженные материалы: список и удаление ----------
const groupOf = (id) => String(id).replace(/-\d+$/, '');
function libraryListHTML() {
  const docs = ctx.S.texts.filter((d) => d.imported);
  const groups = [...new Map(docs.map((d) => [groupOf(d.id), d])).keys()];
  return `<section class="step imp-library" id="imp-library">
    <h2>📚 ${T('imp.history')} <span class="count">${docs.length}</span></h2>
    ${groups.length ? `<ul class="imp-lib">${groups.map((gid) => {
      const items = docs.filter((d) => groupOf(d.id) === gid);
      const d0 = items[0];
      return `<li class="imp-lib-item">
        <details><summary>${subjectCover(d0.subjectId, 28)} <strong>${ctx.esc(d0.section || d0.source || '')}</strong>
          <span class="muted small">${ctx.esc(d0.subject)} · ${formatGrade(d0.grade)} · ${T('imp.paragraphs', { n: items.length })}</span></summary>
          <ul>${items.map((d) => `<li><a href="#/library/${encodeURIComponent(d.id)}">${ctx.esc(d.title)}</a>
            <button type="button" class="icon-btn" data-imp-del="${ctx.esc(d.id)}" title="${T('del.one')}" aria-label="${T('del.one')}: ${ctx.esc(d.title)}">🗑</button></li>`).join('')}</ul>
        </details>
        <button type="button" class="btn ghost small danger" data-imp-del="${ctx.esc(gid)}" data-name="${ctx.esc(d0.section || d0.source || '')}">🗑 ${T('del.material')}</button>
      </li>`;
    }).join('')}</ul>` : `<p class="muted">${T('imp.empty')}</p>`}
  </section>`;
}

async function removeMaterial(id, name) {
  if (!confirm(T('del.confirm', { name }))) return;
  const S = ctx.S;
  const gone = (d) => d.id === id || groupOf(d.id) === id;
  try {
    if (S.server) {
      const r = await fetch(`api/teacher/library/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'X-Teacher-Token': S.auth || '' } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
    } else {
      const docs = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]').filter((d) => !gone(d));
      localStorage.setItem(LOCAL_KEY, JSON.stringify(docs));
    }
    S.texts = S.texts.filter((d) => !(d.imported && gone(d)));
    S.rebuildLibrary?.();
    st.msg = `✓ ${T('del.done')}`;
  } catch (e) { st.msg = `⚠ ${ctx.esc(e.message)}`; }
  ctx.route();
}

function usbHTML() {
  if (st.usbBusy) return `<p class="muted">${T('imp.usbScanning')}</p>`;
  if (!st.usb) return '';
  if (!st.usb.files.length) return `<div class="info">${T('imp.usbNone')}</div>`;
  return `<form class="usb-list step" data-imp-form="usb">
    <h3>${icon('usb', 20)} ${T('imp.usbFound', { n: st.usb.files.length })}</h3>
    <ul>${st.usb.files.map((f, i) => `<li><label><input type="checkbox" name="p" value="${i}" ${f.update || st.usb.files.length <= 10 ? 'checked' : ''}>
      <span>${ctx.esc(f.name)}</span> <span class="muted small">${fmtSize(f.size)} · ${ctx.esc(f.drive)}</span></label></li>`).join('')}</ul>
    <button class="btn primary">${T('imp.usbImport')}</button>
  </form>`;
}

function bar(done, total) {
  const k = total ? Math.min(1, done / total) : 0;
  return `<span class="meter big" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(k * 100)}"><i style="transform:scaleX(${k})"></i></span>`;
}

function statusLine(j) {
  const up = st.uploads[j.id];
  if (up && up.pct < 100) return `${T('imp.uploading', { name: ctx.esc(j.name), pct: up.pct })}${bar(up.pct, 100)}`;
  if (j.status === 'queued') return T('imp.queued');
  if (j.status === 'reading') return `${T('imp.reading', { done: j.done, total: j.total || '…' })}${bar(j.done, j.total)}`;
  if (j.status === 'classifying') return `<span class="spin" aria-hidden="true"></span> ${T('imp.classifying')}`;
  if (j.status === 'error') return `<span class="bad">${T('imp.failed', { err: ctx.esc(j.error || '') })}</span>`;
  return T('imp.ready');
}

function jobHTML(j) {
  const r = j.result;
  const head = `<div class="imp-head"><strong>${ctx.esc(j.name)}</strong> <span class="muted small">${fmtSize(j.size || 0)}${j.source === 'usb' ? ' · USB' : ''}</span></div>`;
  if (j.status === 'done' && r?.kind === 'lab') {
    return `<article class="imp-card ok" data-job="${j.id}">${head}<p>🧪 ${T('imp.addedLab')} <a href="#/labs">${T('imp.lab')}</a></p></article>`;
  }
  if (j.status !== 'ready' || !r) {
    return `<article class="imp-card" data-job="${j.id}">${head}<p class="imp-status">${statusLine(j)}</p>
      ${j.status === 'error' ? `<button class="btn ghost small" data-imp="discard" data-id="${j.id}">${T('imp.discard')}</button>` : ''}</article>`;
  }
  const e = (st.edits[j.id] ||= { subject: r.subject, grade: gradeNum(r.grade) || 7, title: stripGrade(r.title), keep: r.topics.map((_, i) => i) });
  const by = r.by === 'online' ? T('imp.by.online', { model: ctx.esc(r.model || '') }) : r.by === 'local' ? T('imp.by.local', { model: ctx.esc(r.model || '') }) : T('imp.by.keywords');
  return `<article class="imp-card ready" data-job="${j.id}">
    ${head}
    <div class="imp-sort">
      ${subjectCover(e.subject, 48)}
      <label>${T('imp.subject')}<select data-imp-edit="subject" data-id="${j.id}">${SUBJECTS.map((s) => `<option value="${s}" ${s === e.subject ? 'selected' : ''}>${subjName(s)}</option>`).join('')}</select></label>
      <span class="arrow" aria-hidden="true">→</span>
      <label>${T('imp.grade')}<select data-imp-edit="grade" data-id="${j.id}">${[5, 6, 7, 8, 9, 10, 11].map((g) => `<option value="${g}" ${g === Number(e.grade) ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
      <span class="arrow" aria-hidden="true">→</span>
      <span class="imp-count">${T('imp.paragraphs', { n: r.topics.length })}${r.pages ? ` · ${T('imp.pages', { n: r.pages })}` : ''}</span>
    </div>
    <p class="muted small">✦ ${by} · ${T('imp.confidence', { n: Math.round((r.confidence || 0) * 100) })}</p>
    <label class="imp-title">${T('imp.title.field')}<input data-imp-edit="title" data-id="${j.id}" value="${ctx.esc(e.title)}" maxlength="80"></label>
    <details class="imp-topics" ${r.topics.length <= 6 ? 'open' : ''}><summary>${T('imp.paragraphs', { n: e.keep.length })}</summary>
      <ol>${r.topics.slice(0, 60).map((tp, i) => `<li><label><input type="checkbox" data-imp-keep="${i}" data-id="${j.id}" ${e.keep.includes(i) ? 'checked' : ''}>
        <strong>${ctx.esc(tp.title)}</strong></label>
        <span class="muted small">${ctx.esc(tp.summary || '')}</span>
        ${tp.terms?.length ? `<span class="terms">${tp.terms.map((x) => `<span class="chip small">${ctx.esc(x)}</span>`).join('')}</span>` : ''}</li>`).join('')}</ol>
      ${r.topics.length > 60 ? `<p class="muted small">+ ${r.topics.length - 60}</p>` : ''}
    </details>
    <div class="row">
      <button class="btn primary" data-imp="commit" data-id="${j.id}">✓ ${T('imp.add')}</button>
      <button class="btn ghost" data-imp="discard" data-id="${j.id}">${T('imp.discard')}</button>
    </div>
  </article>`;
}

function redraw() {
  const box = document.getElementById('imp-jobs');
  if (!box) return;
  // Перерисовываем только карточки, чтобы не сбить фокус и открытые списки.
  const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.closest('[data-job]')?.dataset.job));
  box.innerHTML = st.jobs.map(jobHTML).join('');
  box.querySelectorAll('details').forEach((d) => { if (open.has(d.closest('[data-job]')?.dataset.job)) d.open = true; });
  const msg = document.getElementById('imp-msg');
  if (msg) msg.innerHTML = st.msg;
}

// ---------- связь с Коробкой ----------
function connect() {
  const S = ctx.S;
  if (!S.server || !S.auth || st.es) return;
  if ('EventSource' in window) {
    st.es = new EventSource(`api/teacher/import-status?token=${encodeURIComponent(S.auth)}`);
    st.es.onmessage = (ev) => { try { merge(JSON.parse(ev.data).jobs); } catch { /* битое событие */ } };
    st.es.onerror = () => { st.es?.close(); st.es = null; setTimeout(() => { if (document.getElementById('imp-jobs')) connect(); }, 3000); };
  }
}

function merge(jobs) {
  const local = st.jobs.filter((j) => j.local);
  st.jobs = [...jobs, ...local];
  redraw();
}

function upload(file) {
  const S = ctx.S;
  const tmp = { id: `up-${Math.random().toString(36).slice(2)}`, name: file.webkitRelativePath || file.name, size: file.size, status: 'queued', local: true };
  st.jobs.push(tmp);
  st.uploads[tmp.id] = { pct: 0 };
  redraw();
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', 'api/teacher/upload');
    xhr.setRequestHeader('X-Teacher-Token', S.auth || '');
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) { st.uploads[tmp.id].pct = Math.round((e.loaded / e.total) * 100); redraw(); } };
    xhr.onload = () => {
      st.jobs = st.jobs.filter((j) => j !== tmp);
      delete st.uploads[tmp.id];
      if (xhr.status === 403) { st.msg = 'PIN'; ctx.viewTeacher(); }
      try { merge([...st.jobs.filter((j) => !j.local), ...(JSON.parse(xhr.responseText).jobs || [])].filter((j, i, a) => a.findIndex((x) => x.id === j.id) === i)); } catch { redraw(); }
      resolve();
    };
    xhr.onerror = () => { tmp.status = 'error'; tmp.error = 'нет связи с Коробкой'; delete st.uploads[tmp.id]; redraw(); resolve(); };
    xhr.send(file);
  });
}

async function handleFiles(files) {
  const S = ctx.S;
  const list = [...files].filter((f) => {
    if (!EXTS.includes(ext(f.name))) { st.msg = T('imp.unsupported', { ext: ctx.esc(ext(f.name) || f.name) }); return false; }
    if (f.size > MAX) { st.msg = T('imp.tooBig'); return false; }
    return true;
  });
  redraw();
  if (!S.server) { for (const f of list) await localImport(f); return; }
  for (const f of list) await upload(f); // по одному: старой сети и диску так легче
}

/** Папка, перетащенная в окно: обходим её содержимое (Chrome, Edge, Firefox). */
async function filesFromDrop(dt) {
  const items = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!items.length) return [...dt.files];
  const out = [];
  const walk = async (entry, depth = 0) => {
    if (entry.isFile) out.push(await new Promise((res, rej) => entry.file(res, rej)));
    else if (entry.isDirectory && depth < 6) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((res) => reader.readEntries(res, () => res([])));
        for (const e of batch) await walk(e, depth + 1);
      } while (batch.length);
    }
  };
  for (const e of items) await walk(e);
  return out;
}

// ---------- без Коробки: разбор TXT/MD в браузере ----------
let KW = null;
async function localImport(file) {
  if (!['.txt', '.md', '.markdown'].includes(ext(file.name)) || file.size > 5 * 1048576) { st.msg = T('imp.needBox'); redraw(); return; }
  KW ||= await ctx.getJSON('data/subject-keywords.json').catch(() => ({}));
  const text = await file.text();
  const topics = splitLocal(text, file.name.replace(/\.[^.]+$/, ''));
  const sample = `${file.name} ${text.slice(0, 20000)}`.toLowerCase();
  const scores = Object.fromEntries(SUBJECTS.map((s) => [s, 0]));
  for (const w of sample.match(/[a-zа-яёәғқңөұүһі]+/g) || []) {
    for (const s of SUBJECTS) if ((KW[s] || []).some((k) => w.startsWith(k))) { scores[s] += 1; break; }
  }
  const subject = SUBJECTS.reduce((a, b) => (scores[b] > scores[a] ? b : a));
  const total = Object.values(scores).reduce((a, b) => a + b, 0) || 1;
  const g = (sample.replace(/_/g, ' ').match(/(\d{1,2})\s*(?:класс|сынып|grade)/) || [])[1];
  const job = { id: `loc-${Date.now()}`, local: true, name: file.name, size: file.size, status: 'ready',
    result: { kind: 'book', title: file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '), subject, grade: g >= 5 && g <= 11 ? Number(g) : null, confidence: +(scores[subject] / total).toFixed(2), by: 'keywords', topics } };
  st.jobs.push(job);
  redraw();
}

function splitLocal(text, title) {
  const out = [];
  let cur = { title, parts: [] };
  const flush = () => { const tx = cur.parts.join(' ').replace(/\s+/g, ' ').trim(); if (tx.length >= 150) out.push({ title: cur.title, text: tx.slice(0, 20000), summary: (tx.match(/^.{40,240}?[.!?](\s|$)/) || [tx.slice(0, 200)])[0].trim(), terms: [] }); };
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    if (/^(#{1,4}\s|§\s*\d|(Параграф|Тема|Глава|Тақырып|Chapter)\s+\d)/i.test(s) && s.length < 130) { flush(); cur = { title: s.replace(/^#+\s*/, ''), parts: [] }; } else cur.parts.push(s);
  }
  flush();
  return out.slice(0, 200);
}

// ---------- подтверждение ----------
async function commit(id) {
  const S = ctx.S;
  const j = st.jobs.find((x) => x.id === id);
  const e = st.edits[id];
  if (!j || !e) return;
  if (j.local && !S.server) {
    const docs = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
    const added = j.result.topics.filter((_, i) => e.keep.includes(i)).map((tp, i) => ({
      id: `${id}-${i}`, grade: String(e.grade || 7), section: e.title, title: tp.title, text: tp.text, summary: tp.summary, terms: tp.terms,
      subjectId: e.subject, subject: T(`subj.${e.subject}`), imported: true, source: j.name }));
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify([...docs, ...added])); } catch { st.msg = '⚠ localStorage'; }
    addToLibrary(added);
    st.jobs = st.jobs.filter((x) => x !== j);
    st.msg = `✓ ${T('imp.added', { n: added.length })}`;
    ctx.route();
    return;
  }
  try {
    const res = await ctx.teacherPost(`api/teacher/import/${encodeURIComponent(id)}/commit`, { subject: e.subject, grade: e.grade, title: e.title, keep: e.keep });
    st.msg = `✓ ${T('imp.added', { n: res.added })}`;
    addToLibrary(await importedDocs(S));
  } catch (err) { st.msg = `⚠ ${ctx.esc(err.message)}`; }
  st.jobs = st.jobs.filter((x) => x.id !== id);
  ctx.route(); // обновить и карточки, и список «Загруженные материалы»
}

/** Новые темы сразу видны в «Библиотеке» и в поиске Совы на этом устройстве. */
function addToLibrary(docs) {
  const S = ctx.S;
  const have = new Set(S.texts.map((d) => d.id));
  const fresh = docs.filter((d) => !have.has(d.id)).map((d) => ({ ...d, subject: S.subjects.find((s) => s.id === d.subjectId)?.name || d.subject }));
  if (!fresh.length) return;
  S.texts.push(...fresh);
  S.rebuildLibrary?.();
}

// ---------- события ----------
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.id === 'imp-files' || el.id === 'imp-dir') { handleFiles(el.files); el.value = ''; return; }
  if (el.dataset.impEdit) {
    const e = st.edits[el.dataset.id];
    e[el.dataset.impEdit] = el.dataset.impEdit === 'grade' ? Number(el.value) : el.value;
    if (el.dataset.impEdit === 'subject') redraw();
  }
  if (el.dataset.impKeep !== undefined) {
    const e = st.edits[el.dataset.id];
    const i = Number(el.dataset.impKeep);
    e.keep = el.checked ? [...new Set([...e.keep, i])] : e.keep.filter((x) => x !== i);
  }
});
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.dataset?.impEdit === 'title') st.edits[el.dataset.id].title = el.value;
});
document.addEventListener('click', (ev) => {
  const del = ev.target.closest('[data-imp-del]');
  if (del) { ev.preventDefault(); removeMaterial(del.dataset.impDel, del.dataset.name || del.closest('li')?.querySelector('a')?.textContent || ''); }
});
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-imp]');
  if (!b) return;
  const act = b.dataset.imp;
  if (act === 'commit') { b.disabled = true; await commit(b.dataset.id); }
  if (act === 'discard') {
    const id = b.dataset.id;
    st.jobs = st.jobs.filter((j) => j.id !== id);
    if (ctx.S.server && !id.startsWith('up-') && !id.startsWith('loc-')) ctx.teacherPost(`api/teacher/import/${encodeURIComponent(id)}/discard`, {}).catch(() => {});
    redraw();
  }
  if (act === 'usb') {
    st.usbBusy = true; st.usb = null; ctx.route();
    try {
      const r = await fetch('api/teacher/usb-scan', { headers: { 'X-Teacher-Token': ctx.S.auth || '' } });
      st.usb = await r.json();
      if (!r.ok) throw new Error(st.usb.error);
    } catch (err) { st.usb = { files: [] }; st.msg = `⚠ ${ctx.esc(err.message || '')}`; }
    st.usbBusy = false; ctx.route();
  }
});
document.addEventListener('submit', async (ev) => {
  const f = ev.target.closest('[data-imp-form="usb"]');
  if (!f) return;
  ev.preventDefault();
  const paths = [...f.querySelectorAll('input[name="p"]:checked')].map((i) => st.usb.files[Number(i.value)].path);
  if (!paths.length) return;
  try {
    const res = await ctx.teacherPost('api/teacher/usb-import', { paths });
    st.usb = null;
    merge([...st.jobs.filter((j) => !j.local), ...res.jobs]);
    ctx.route();
  } catch (err) { st.msg = `⚠ ${ctx.esc(err.message)}`; redraw(); }
});
// Перетаскивание: подсветка зоны и приём файлов/папок.
for (const type of ['dragenter', 'dragover']) {
  document.addEventListener(type, (ev) => {
    const z = ev.target.closest?.('#dropzone');
    if (!z) return;
    ev.preventDefault();
    z.classList.add('over');
  });
}
document.addEventListener('dragleave', (ev) => ev.target.closest?.('#dropzone')?.classList.remove('over'));
document.addEventListener('drop', async (ev) => {
  const z = ev.target.closest?.('#dropzone');
  if (!z) return;
  ev.preventDefault();
  z.classList.remove('over');
  handleFiles(await filesFromDrop(ev.dataTransfer));
});
document.addEventListener('keydown', (ev) => {
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.id === 'dropzone') { ev.preventDefault(); document.getElementById('imp-files')?.click(); }
});
