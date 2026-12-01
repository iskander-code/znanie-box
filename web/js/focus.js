// «Фокус урока»: класс (5–11) + предмет — общий для «Библиотеки», «Что будет, если…», «Собери сам» и «Опытов».
// Ничего не прячет: подходящее показывается первым блоком «По программе выбранного урока»,
// остальное — ниже, в блоке «Другие классы и предметы — для свободного исследования».
import { t as T, formatGrade, gradeNum, getLang } from './i18n.js';

const SUBJECTS = ['history', 'physics', 'algebra', 'geometry', 'biology', 'chemistry', 'geography'];
let ctx;

export function initFocus(c) {
  ctx = c;
  ctx.S.focus = { grade: 'all', subject: 'all', ...ctx.store.get('focus', {}) };
}

export const focus = () => ctx.S.focus;
export const focusActive = () => focus().grade !== 'all' || focus().subject !== 'all';

export function setFocus(patch) {
  Object.assign(ctx.S.focus, patch);
  ctx.store.set('focus', ctx.S.focus);
  const g = gradeNum(ctx.S.focus.grade);
  if (g && g >= 5) { ctx.S.chat.grade = g; ctx.store.set('grade', g); } // Сова объясняет на уровне класса урока
}

/** Предмет схемы: по полю subjectId, по теме-источнику или по названию предмета. */
export function graphSubject(g) {
  if (g.subjectId) return g.subjectId;
  const doc = g.text && ctx.S.texts.find((d) => d.id === g.text);
  if (doc) return doc.subjectId;
  return ctx.S.subjects.find((s) => s.name === g.subject)?.id || 'other';
}

/** Подходит ли элемент к фокусу: {grade, subject} или {grades: [..], subject}. */
export function matches({ grade, grades, subject }) {
  const f = focus();
  if (f.subject !== 'all' && subject !== f.subject) return false;
  if (f.grade === 'all') return true;
  const want = Number(f.grade);
  if (grades) return grades.some((x) => gradeNum(x) === want);
  return gradeNum(grade) === want;
}

/** Делит список на «по уроку» и «остальное». */
export function split(items, keyFn) {
  if (!focusActive()) return [items, []];
  const a = [];
  const b = [];
  for (const it of items) (matches(keyFn(it)) ? a : b).push(it);
  return [a, b];
}

const label = () => {
  const f = focus();
  const parts = [];
  if (f.grade !== 'all') parts.push(formatGrade(f.grade, getLang()));
  if (f.subject !== 'all') parts.push(T(`subj.${f.subject}`));
  return parts.join(' · ');
};

/** Панель выбора фокуса. */
export function focusBarHTML() {
  const f = focus();
  return `<div class="focus-bar" role="group" aria-label="${T('focus.title')}">
    <span class="focus-ico" aria-hidden="true">🎯</span><strong>${T('focus.title')}:</strong>
    <select data-focus="grade" aria-label="${T('imp.grade')}">
      <option value="all" ${f.grade === 'all' ? 'selected' : ''}>${T('focus.allGrades')}</option>
      ${[5, 6, 7, 8, 9, 10, 11].map((g) => `<option value="${g}" ${String(f.grade) === String(g) ? 'selected' : ''}>${formatGrade(g, getLang())}</option>`).join('')}
    </select>
    <select data-focus="subject" aria-label="${T('imp.subject')}">
      <option value="all" ${f.subject === 'all' ? 'selected' : ''}>${T('focus.allSubjects')}</option>
      ${SUBJECTS.map((s) => `<option value="${s}" ${f.subject === s ? 'selected' : ''}>${T(`subj.${s}`)}</option>`).join('')}
    </select>
    ${focusActive() ? `<button type="button" class="btn ghost small" data-focus-reset>✕ ${T('focus.reset')}</button>` : ''}
  </div>`;
}

/** Два блока: по уроку и для свободного исследования. render(list) возвращает HTML списка. */
export function focusSections(items, keyFn, render) {
  const [mine, rest] = split(items, keyFn);
  if (!focusActive()) return render(items);
  return `<section class="focus-match">
      <h2>📌 ${T('focus.match')}: <span class="focus-label">${label()}</span> <span class="count">${mine.length}</span></h2>
      ${mine.length ? render(mine) : `<p class="muted">${T('focus.none')}</p>`}
    </section>
    ${rest.length ? `<details class="focus-rest" ${mine.length ? '' : 'open'}>
      <summary>🔭 ${T('focus.rest')} <span class="count">${rest.length}</span></summary>
      ${render(rest)}
    </details>` : ''}`;
}

document.addEventListener('change', (ev) => {
  const el = ev.target.closest('[data-focus]');
  if (!el) return;
  setFocus({ [el.dataset.focus]: el.value });
  ctx.route();
});
document.addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-focus-reset]')) return;
  setFocus({ grade: 'all', subject: 'all' });
  ctx.route();
});
