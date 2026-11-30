// «Тетрадь открытий»: бейджи ученика. Хранятся только на этом устройстве (localStorage).
import { t } from './i18n.js';
import { badge } from './illustrations.js';

const KEY = 'discoveries';
export const BADGES = [
  { id: 'explorer', event: 'lab', need: 3 },
  { id: 'predictor', event: 'predict', need: 3 },
  { id: 'critic', event: 'ask', need: 5 },
  { id: 'builder', event: 'build', need: 1 },
];

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (d) => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* приватный режим */ } };

/** Отмечает событие (lab / predict / ask / build). Для опытов считаются разные опыты. */
export function track(event, id = '') {
  const d = load();
  const list = new Set(d[event] || []);
  const before = BADGES.filter((b) => earned(b, d));
  list.add(id || String(Date.now()));
  d[event] = [...list].slice(-50);
  save(d);
  const fresh = BADGES.filter((b) => earned(b, d) && !before.includes(b));
  fresh.forEach(toast);
}

const count = (b, d) => Math.min((d[b.event] || []).length, b.need);
const earned = (b, d) => count(b, d) >= b.need;

function toast(b) {
  const el = document.createElement('div');
  el.className = 'badge-toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `${badge(b.id, true, 40)}<span>${t('badge.got', { name: t(`badge.${b.id}`) })}</span>`;
  document.body.append(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3700);
}

/** Блок «Тетрадь открытий» с прогрессом каждого бейджа. */
export function discoveriesHTML() {
  const d = load();
  return `<section class="discoveries" aria-labelledby="disc-h">
    <h2 id="disc-h">📓 ${t('qs.badges')}</h2>
    <div class="badges">${BADGES.map((b) => {
      const n = count(b, d);
      const on = n >= b.need;
      return `<div class="badge-card${on ? ' on' : ''}">
        ${badge(b.id, on)}
        <strong>${t(`badge.${b.id}`)}</strong>
        <span class="muted small">${t(`badge.${b.id}.d`)}</span>
        <span class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="${b.need}" aria-valuenow="${n}" aria-label="${t('badge.progress', { done: n, total: b.need })}"><i style="transform:scaleX(${n / b.need})"></i></span>
      </div>`;
    }).join('')}</div>
  </section>`;
}
