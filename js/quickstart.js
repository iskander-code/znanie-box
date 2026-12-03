// «Быстрый старт»: модальное окно-гайд с переключателем ролей (ученик / учитель / подключить класс).
import { t } from './i18n.js';
import { owl, icon } from './illustrations.js';

const ROLES = {
  student: { owl: 'hint', steps: [['s1', 'sova'], ['s2', 'explore'], ['s3', 'labs']], go: ['qs.try', '#/explore/demo'] },
  teacher: { owl: 'think', steps: [['t1', 'usb'], ['t2', 'ai'], ['t3', 'pin']], go: ['qs.openTeacher', '#/teacher/import'] },
  net: { owl: 'joy', steps: [['n1', 'laptop'], ['n2', 'hotspot'], ['n3', 'qr']], go: ['qs.openConnect', '#/connect'] },
};
let role = 'student';
let lastFocus = null;
let demoTarget = () => '#/explore';

/** Куда ведёт «Попробовать прямо сейчас» — первая схема «Что будет, если…». */
export const setDemoTarget = (fn) => { demoTarget = fn; };

function body() {
  const r = ROLES[role];
  const go = role === 'student' ? demoTarget() : r.go[1];
  return `
    <div class="qs-roles" role="tablist" aria-label="${t('qs.title')}">
      ${Object.keys(ROLES).map((id) => `<button type="button" role="tab" data-qs-role="${id}" aria-selected="${id === role}">${t(`qs.role.${id}`)}</button>`).join('')}
    </div>
    <div class="qs-body" role="tabpanel">
      <div class="qs-owl">${owl(r.owl, 92)}</div>
      <ol class="qs-steps">${r.steps.map(([k, ic], i) => `
        <li class="qs-step" style="--i:${i}">
          <span class="qs-ico">${icon(ic, 26)}</span>
          <span class="qs-n">${t('qs.step', { n: i + 1 })}</span>
          <strong>${t(`qs.${k}.t`)}</strong>
          <span class="muted">${t(`qs.${k}.d`)}</span>
        </li>`).join('')}</ol>
    </div>
    <div class="qs-foot">
      <a class="btn qs-go" href="${go}" data-qs-close>${icon('rocket', 18)} ${t(r.go[0])}</a>
      <button type="button" class="btn ghost" data-qs-close>${t('qs.close')}</button>
    </div>`;
}

function render() {
  const box = document.getElementById('qs-modal');
  if (box) box.querySelector('.qs-inner').innerHTML = body();
}

export function openQuickStart(startRole) {
  if (startRole && ROLES[startRole]) role = startRole;
  let box = document.getElementById('qs-modal');
  lastFocus = document.activeElement;
  if (!box) {
    box = document.createElement('div');
    box.id = 'qs-modal';
    box.className = 'qs-modal';
    box.innerHTML = `<div class="qs-card" role="dialog" aria-modal="true" aria-labelledby="qs-h">
      <button type="button" class="qs-x" data-qs-close aria-label="${t('qs.close')}">✕</button>
      <h2 id="qs-h">${icon('rocket', 22)} ${t('qs.title')}</h2>
      <p class="muted">${t('qs.sub')}</p>
      <div class="qs-inner"></div></div>`;
    box.addEventListener('click', (ev) => {
      const tab = ev.target.closest('[data-qs-role]');
      if (tab) { role = tab.dataset.qsRole; render(); box.querySelector(`[data-qs-role="${role}"]`)?.focus(); return; }
      if (ev.target === box || ev.target.closest('[data-qs-close]')) closeQuickStart();
    });
    box.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') closeQuickStart();
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
        const tab = ev.target.closest('[data-qs-role]');
        if (!tab) return;
        const ids = Object.keys(ROLES);
        role = ids[(ids.indexOf(role) + (ev.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length];
        render();
        box.querySelector(`[data-qs-role="${role}"]`)?.focus();
      }
    });
    document.body.append(box);
  } else {
    box.querySelector('#qs-h').innerHTML = `${icon('rocket', 22)} ${t('qs.title')}`;
    box.querySelector('.qs-card > p').textContent = t('qs.sub');
  }
  render();
  box.hidden = false;
  document.body.classList.add('modal-open');
  box.querySelector('[aria-selected="true"]')?.focus();
}

export function closeQuickStart() {
  const box = document.getElementById('qs-modal');
  if (!box || box.hidden) return;
  box.hidden = true;
  document.body.classList.remove('modal-open');
  lastFocus?.focus?.();
}

/** Если окно открыто во время смены языка — перерисовать. */
export function refreshQuickStart() {
  const box = document.getElementById('qs-modal');
  if (box && !box.hidden) openQuickStart();
}
