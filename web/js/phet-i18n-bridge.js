// Язык внутри симуляторов PhET и собственных опытов.
//
// • РУС и ENG: офлайн-файлы PhET содержат эти языки — опыт открывается с ?locale=ru / ?locale=en.
// • ҚАЗ: казахских строк в файлах нет. Загрузчик берёт HTML опыта (из кэша устройства или с Коробки),
//   сразу после блока строк PhET вставляет набор «kk»: термины из словаря web/data/phet-terms.json
//   (261 термин: Voltage → Кернеу, Reset All → Барлығын қалпына келтіру…), остальное — русские строки.
//   Симулятор сам выбирает kk, потому что такой набор теперь есть (phet.chipper.strings.kk).
// • Собственные опыты (web/sims) и текст, который рисуется в DOM/SVG, переводятся мостом по тексту
//   с MutationObserver — подписи меняются и при работе опыта.

let TERMS = null;
let lastBlob = null;

async function terms() {
  if (!TERMS) {
    try { TERMS = (await (await fetch('data/phet-terms.json')).json()).terms || {}; } catch { TERMS = {}; }
  }
  return TERMS;
}

const MARKS = /[‪-‮]/g;

/** Скрипт, который внутри опыта добавляет казахский набор строк. */
function kkScript(dict) {
  return `<script>(function(){try{var D=${JSON.stringify(dict)};var S=window.phet&&phet.chipper&&phet.chipper.strings;if(!S||S.kk)return;
var en=S.en||{},ru=S.ru||{},kk={},M=/[\\u202a-\\u202e]/g;
for(var k in en){var v=en[k];if(typeof v!=='string'){kk[k]=v;continue;}var core=v.replace(M,'').trim();var t=D[core]||D[core.toLowerCase()];
kk[k]=t?v.replace(core,t):(ru[k]!==undefined?ru[k]:v);}
for(var r in ru){if(!(r in kk))kk[r]=ru[r];}S.kk=kk;phet.chipper.locale='kk';}catch(e){}})();</script>`;
}

/**
 * Адрес опыта для языка интерфейса. Для ҚАЗ — blob-адрес с вставленным казахским набором строк;
 * если что-то пошло не так — русская версия (опыт откроется в любом случае).
 */
export async function labURL(lab, lang, params) {
  if (lab.src) return lab.src; // свои опыты переводит мост по тексту
  const base = `phet/${lab.id}.html`;
  if (lang !== 'kk') return `${base}${params}&locale=${lang === 'en' ? 'en' : 'ru'}`;
  // Офлайн-режим установлен: казахский набор вставляет service worker, адрес и параметры остаются обычными.
  if (navigator.serviceWorker?.controller) return `${base}${params}&locale=kk`;
  try {
    const [html, t] = await Promise.all([fetch(base).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }), terms()]);
    const dict = {};
    for (const [en, [kk]] of Object.entries(t)) { dict[en] = kk; dict[en.toLowerCase()] ||= kk; }
    const i = html.indexOf('phet.chipper.strings');
    const end = i >= 0 ? html.indexOf('</script>', i) : -1;
    if (end < 0) return `${base}${params}&locale=ru`;
    // Параметры (без статистики, без внешних ссылок, locale=kk) выставляются в самом начале документа:
    // у blob-адреса не может быть строки запроса, поэтому меняем её через history до запуска PhET.
    const head = `<script>try{history.replaceState(null,'',location.href.split('?')[0]+'${params}&locale=kk')}catch(e){}</script>`;
    const h = html.indexOf('<head>');
    let patched = html.slice(0, end + 9) + kkScript(dict) + html.slice(end + 9);
    if (h >= 0) patched = patched.slice(0, h + 6) + head + patched.slice(h + 6);
    if (lastBlob) URL.revokeObjectURL(lastBlob);
    lastBlob = URL.createObjectURL(new Blob([patched], { type: 'text/html' }));
    return lastBlob;
  } catch {
    return `${base}${params}&locale=ru`;
  }
}

// ---------- мост по тексту: свои опыты и подписи в DOM/SVG ----------
function buildMap(t, lang) {
  // Ключи — английский и русский текст, значение — перевод на язык интерфейса.
  const map = new Map();
  for (const [en, [kk, ru]] of Object.entries(t)) {
    const to = lang === 'kk' ? kk : lang === 'en' ? en : ru;
    for (const from of [en, ru]) if (from && from !== to) map.set(from.toLowerCase(), to);
  }
  return map;
}

function translateNode(node, map) {
  const v = node.nodeValue;
  const core = v.replace(MARKS, '').trim();
  if (!core || core.length > 40) return;
  const t = map.get(core.toLowerCase());
  if (t && t !== core) node.nodeValue = v.replace(core, t);
}

function walk(root, map) {
  const doc = root.ownerDocument || root;
  const it = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = it.nextNode(); n; n = it.nextNode()) {
    const p = n.parentNode?.nodeName;
    if (p !== 'SCRIPT' && p !== 'STYLE') translateNode(n, map);
  }
}

/** Подключить мост к iframe опыта (тот же источник: Коробка, сайт или blob). */
export async function attachBridge(iframe, lang) {
  if (!iframe) return;
  const map = buildMap(await terms(), lang);
  const run = () => {
    let doc;
    try { doc = iframe.contentDocument; } catch { return; } // чужой источник — не трогаем
    if (!doc?.body || doc.URL === 'about:blank') return;
    walk(doc.body, map);
    const obs = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'characterData') translateNode(m.target, map);
        else m.addedNodes.forEach((n) => (n.nodeType === 3 ? translateNode(n, map) : n.nodeType === 1 && walk(n, map)));
      }
    });
    obs.observe(doc.body, { childList: true, subtree: true, characterData: true });
  };
  iframe.addEventListener('load', run);
}
