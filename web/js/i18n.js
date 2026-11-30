// Трёхъязычие: қазақша / русский / English. Без сети: словари лежат в web/data/locales.
//
// Два механизма:
//  • t('ключ', {n: 5}) — для нового кода (быстрый старт, загрузка учебников, шпаргалки);
//  • словарь «phrases» — перевод готовой разметки по точному совпадению русской фразы.
//    Наблюдатель за DOM переводит каждый новый текстовый узел и атрибуты placeholder / title /
//    aria-label, а оригинал запоминает — поэтому язык переключается туда и обратно без перезагрузки.

export const LANGS = [
  { id: 'kk', short: 'ҚАЗ', name: 'Қазақша' },
  { id: 'ru', short: 'РУС', name: 'Русский' },
  { id: 'en', short: 'ENG', name: 'English' },
];
const IDS = LANGS.map((l) => l.id);
const ATTRS = ['placeholder', 'title', 'aria-label'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);

let lang = 'ru';
let dict = { keys: {}, phrases: {} };
let base = { keys: {} }; // русские ключи — запасной вариант
const origText = new WeakMap(); // текстовый узел → русский оригинал
const origAttr = new WeakMap(); // элемент → {атрибут: оригинал}
let observer = null;
const listeners = new Set();

function detect() {
  try {
    const saved = localStorage.getItem('lang');
    if (IDS.includes(saved)) return saved;
  } catch { /* приватный режим */ }
  const nav = (navigator.language || 'ru').slice(0, 2).toLowerCase();
  return nav === 'kk' ? 'kk' : nav === 'en' ? 'en' : 'ru';
}

async function load(id) {
  try {
    const r = await fetch(`data/locales/${id}.json`);
    if (r.ok) return await r.json();
  } catch { /* нет файла — останется русский */ }
  return { keys: {}, phrases: {} };
}

export const getLang = () => lang;

/** Перевод по ключу с подстановкой {n}. */
export function t(key, vars) {
  let s = dict.keys[key] ?? base.keys[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}

/** Перевод русской фразы (для строк, собранных в коде). */
export function tr(ru) {
  if (lang === 'ru' || !ru) return ru;
  return dict.phrases[ru.trim()] ?? ru;
}

function translateText(node) {
  const has = origText.has(node);
  const orig = has ? origText.get(node) : node.nodeValue;
  const key = orig.trim();
  if (!key) return;
  const out = lang === 'ru' ? null : dict.phrases[key];
  if (out) {
    if (!has) origText.set(node, orig);
    const v = orig.replace(key, out);
    if (node.nodeValue !== v) node.nodeValue = v;
  } else if (has && node.nodeValue !== orig) {
    node.nodeValue = orig;
  }
}

function translateAttrs(el) {
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const saved = origAttr.get(el) || {};
    const orig = saved[a] ?? el.getAttribute(a);
    const out = lang === 'ru' ? null : dict.phrases[orig.trim()];
    if (out) {
      saved[a] = orig;
      origAttr.set(el, saved);
      if (el.getAttribute(a) !== out) el.setAttribute(a, out);
    } else if (saved[a] && el.getAttribute(a) !== saved[a]) {
      el.setAttribute(a, saved[a]);
    }
  }
}

/** Переводит поддерево: текст, атрибуты и элементы с data-i18n="ключ". */
export function translateTree(root) {
  if (!root) return;
  if (root.nodeType === 3) { if (!SKIP.has(root.parentNode?.nodeName)) translateText(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
  if (root.nodeType === 1) {
    if (SKIP.has(root.nodeName) || root.closest?.('[data-no-i18n]')) return;
    translateAttrs(root);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeType === 1 && (SKIP.has(n.nodeName) || n.hasAttribute('data-no-i18n'))
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 3) translateText(n);
    else {
      translateAttrs(n);
      const k = n.getAttribute('data-i18n');
      if (k) n.textContent = t(k);
    }
  }
}

function observe() {
  if (observer) return;
  observer = new MutationObserver((list) => {
    if (lang === 'ru') return; // русская разметка уже на месте
    for (const m of list) m.addedNodes.forEach((n) => translateTree(n));
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

/** Загружает словари и переводит страницу. Вызывается до первой отрисовки. */
export async function initI18n() {
  lang = detect();
  base = await load('ru');
  dict = lang === 'ru' ? base : await load(lang);
  document.documentElement.lang = lang;
  translateTree(document.body);
  observe();
  return lang;
}

/** Переключение языка: словарь, вся страница, подписчики (перерисовка экрана). */
export async function setLang(id) {
  if (!IDS.includes(id) || id === lang) return;
  dict = id === 'ru' ? base : await load(id);
  lang = id;
  try { localStorage.setItem('lang', id); } catch { /* не сохранится — не страшно */ }
  document.documentElement.lang = id;
  translateTree(document.body);
  listeners.forEach((fn) => fn(id));
}

export const onLangChange = (fn) => listeners.add(fn);

/** Переключатель ҚАЗ | РУС | ENG. */
export function langSwitchHTML(cls = '') {
  return `<div class="lang-switch ${cls}" role="group" aria-label="${t('lang.label')}" data-no-i18n>${LANGS.map((l) =>
    `<button type="button" data-lang="${l.id}" lang="${l.id}" aria-pressed="${l.id === lang}" title="${l.name}">${l.short}</button>`).join('')}</div>`;
}

export function syncLangButtons() {
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
}

/** Указание языка для запросов к нейросети прямо из браузера (без коробки). */
const DIRECTIVE = {
  kk: 'ТІЛ: Барлық жауапты тек қазақ тілінде жаз (әдеби, оқулық тілі). Жоғарыдағы «по-русски» деген нұсқауларды елеме. Схема түйіндерінің атауларын да қазақша жаз; мәтіннен алынған дәйексөздерді түпнұсқа тілінде сөзбе-сөз көшір.',
  en: 'LANGUAGE: Write every answer only in English. Ignore any earlier instruction to answer in Russian. Schema node names must be in English too; quotes from the source text stay verbatim in the original language.',
};
const REMINDER = { kk: 'Жауапты тек қазақ тілінде жаз.', en: 'Answer in English only.' };

export function withLang(messages, id = lang) {
  if (id === 'ru' || !messages?.length || String(messages[0].content || '').includes(DIRECTIVE[id])) return messages;
  const msgs = messages.map((m) => ({ ...m }));
  if (msgs[0].role === 'system') msgs[0].content = `${msgs[0].content}\n\n${DIRECTIVE[id]}`;
  else msgs.unshift({ role: 'system', content: DIRECTIVE[id] });
  const last = msgs[msgs.length - 1];
  if (last.role === 'user') last.content = `${last.content}\n\n(${REMINDER[id]})`;
  return msgs;
}
