// «Мои отправленные работы и проверка учителя»: ученик видит оценку и комментарий учителя.
// На Коробке работа привязана к секретному ключу (выдаёт сервер при отправке, хранится только на устройстве
// ученика) — чужие отзывы увидеть нельзя. Без Коробки отзыв берётся из памяти этого же устройства.
import { t as T } from './i18n.js';

const KEY = 'my-works';
const LOCAL_WORKS = 'student-works';
let ctx;
const st = { status: {}, checkedAt: 0, busy: false, timer: 0 };

export function initFeedback(c) { ctx = c; }

const mine = () => ctx.store.get(KEY, []);

/** Запомнить отправленную работу (token — с Коробки, localId — без неё). */
export function rememberWork(entry) {
  const all = mine().filter((w) => !(entry.token && w.token === entry.token));
  all.unshift({ ...entry, created: entry.created || Date.now() / 1000 });
  ctx.store.set(KEY, all.slice(0, 30));
  st.checkedAt = 0;
}

async function refresh() {
  const works = mine();
  if (!works.length || st.busy) return;
  st.busy = true;
  try {
    if (ctx.S.server) {
      const tokens = works.filter((w) => w.token).map((w) => w.token);
      if (tokens.length) {
        const res = await ctx.postJSON('api/student-works/status', { tokens });
        for (const w of res.works || []) st.status[w.token] = w;
      }
    }
    const local = ctx.store.get(LOCAL_WORKS, []);
    for (const w of works.filter((x) => x.localId)) {
      const x = local.find((y) => String(y.id) === String(w.localId));
      if (x) st.status[`l${w.localId}`] = { reviewed: !!x.reviewed, grade: x.grade || '', comment: x.comment || '' };
    }
    st.checkedAt = Date.now();
  } catch { /* нет связи — покажем прошлый статус */ } finally { st.busy = false; }
  paint();
}

function cardHTML(w) {
  const s = st.status[w.token || `l${w.localId}`] || {};
  const done = !!s.reviewed;
  const when = new Date((w.created || 0) * 1000).toLocaleDateString(document.documentElement.lang || 'ru', { day: 'numeric', month: 'short' });
  return `<li class="fb-card${done ? ' done' : ''}">
    <div class="fb-head"><strong>${ctx.esc(w.topic)}</strong>
      <span class="fb-badge ${done ? 'ok' : 'wait'}">${done ? `✓ ${T('fb.checked')}` : `⏳ ${T('fb.waiting')}`}</span></div>
    <span class="muted small">${when}</span>
    ${done ? `${s.grade ? `<p class="fb-grade">${T('fb.grade')}: <b>${ctx.esc(s.grade)}</b></p>` : ''}
      ${s.comment ? `<blockquote class="fb-comment">${ctx.esc(s.comment)}</blockquote>` : `<p class="muted small">${T('fb.noComment')}</p>`}` : ''}
  </li>`;
}

function bodyHTML() {
  const works = mine();
  if (!works.length) return `<p class="muted small">${T('fb.empty')}</p>`;
  const checked = st.checkedAt ? new Date(st.checkedAt).toLocaleTimeString(document.documentElement.lang || 'ru', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  return `<ul class="fb-list">${works.slice(0, 8).map(cardHTML).join('')}</ul>
    <div class="row"><button type="button" class="btn small" data-fb="refresh" ${st.busy ? 'disabled' : ''}>↻ ${T('fb.check')}</button>
    <span class="muted small" role="status">${T('fb.updated', { time: checked })}${ctx.S.server ? ` · ${T('fb.auto')}` : ''}</span></div>`;
}

function paint() {
  const box = document.getElementById('my-works-body');
  if (box) box.innerHTML = bodyHTML();
}

/** Панель для «Песочницы» и «Собери сам». */
export function myWorksHTML() {
  const n = mine().length;
  setTimeout(start, 0);
  return `<details class="my-works step" id="my-works" ${n ? 'open' : ''}>
    <summary>📬 ${T('fb.title')}${n ? ` <span class="count">${n}</span>` : ''}</summary>
    <div id="my-works-body">${bodyHTML()}</div>
  </details>`;
}

function start() {
  if (!document.getElementById('my-works')) return;
  if (Date.now() - st.checkedAt > 5000) refresh();
  clearInterval(st.timer);
  if (!ctx.S.server) return;
  // Каждые 10 секунд, пока панель на экране и вкладка видима.
  st.timer = setInterval(() => {
    if (!document.getElementById('my-works')) { clearInterval(st.timer); return; }
    if (!document.hidden) refresh();
  }, 10000);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-fb="refresh"]')) refresh();
  });
}
