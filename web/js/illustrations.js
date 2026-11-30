// Лёгкая векторная графика без файлов-картинок: маскот Сова, обложки предметов, бейджи.
// Цвета — из CSS-переменных темы (--owl-*, --subj-*), поэтому светлая, тёмная и тема
// для особых потребностей (Okabe-Ito) работают без отдельных рисунков.

const svg = (body, vb = '0 0 120 120', cls = '', label = '') =>
  `<svg class="${cls}" viewBox="${vb}" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'} focusable="false">${body}</svg>`;

// ---------- Сова ----------
// Общее тело; эмоция меняет глаза, крылья и предмет в лапах.
const EYES = {
  open: '<circle cx="47" cy="50" r="13" fill="#fff"/><circle cx="73" cy="50" r="13" fill="#fff"/><circle class="pupil" cx="49" cy="51" r="6" fill="var(--owl-ink)"/><circle class="pupil" cx="71" cy="51" r="6" fill="var(--owl-ink)"/><circle cx="51" cy="48" r="2" fill="#fff"/><circle cx="73" cy="48" r="2" fill="#fff"/>',
  up: '<circle cx="47" cy="50" r="13" fill="#fff"/><circle cx="73" cy="50" r="13" fill="#fff"/><circle cx="50" cy="45" r="6" fill="var(--owl-ink)"/><circle cx="76" cy="45" r="6" fill="var(--owl-ink)"/>',
  happy: '<path d="M37 52q10-11 20 0M63 52q10-11 20 0" fill="none" stroke="var(--owl-ink)" stroke-width="4" stroke-linecap="round"/>',
};
const BODY = (eyes) => `
  <path d="M30 34l8 14M90 34l-8 14" stroke="var(--owl-body)" stroke-width="9" stroke-linecap="round"/>
  <ellipse cx="60" cy="68" rx="34" ry="40" fill="var(--owl-body)"/>
  <ellipse cx="60" cy="80" rx="22" ry="25" fill="var(--owl-belly)"/>
  <path d="M50 78q5 4 10 0q5 4 10 0M50 88q5 4 10 0q5 4 10 0" fill="none" stroke="var(--owl-body)" stroke-width="2" opacity=".5"/>
  <circle cx="47" cy="50" r="16" fill="var(--owl-face)"/><circle cx="73" cy="50" r="16" fill="var(--owl-face)"/>
  ${EYES[eyes]}
  <path d="M56 60l4 7 4-7z" fill="var(--owl-beak)"/>
  <path d="M48 106h8M64 106h8" stroke="var(--owl-beak)" stroke-width="4" stroke-linecap="round"/>`;
const WING_L = '<path d="M27 66q-8 16 4 30q6-14 4-30z" fill="var(--owl-wing)"/>';
const WING_R = '<path d="M93 66q8 16-4 30q-6-14-4-30z" fill="var(--owl-wing)"/>';

const MOODS = {
  // думает: глаза вверх, облачко с вопросом
  think: () => `${BODY('up')}${WING_L}${WING_R}
    <g class="owl-prop"><circle cx="100" cy="22" r="13" fill="var(--surface)" stroke="var(--owl-body)" stroke-width="2"/><circle cx="88" cy="38" r="3" fill="var(--owl-body)"/>
    <text x="100" y="28" text-anchor="middle" font-size="17" font-weight="700" fill="var(--owl-body)">?</text></g>`,
  // подсказывает: крыло поднято, лампочка
  hint: () => `${BODY('open')}${WING_L}<path class="owl-wave" d="M92 64q16-6 18-24q-14 6-20 18z" fill="var(--owl-wing)"/>
    <g class="owl-prop"><circle cx="104" cy="22" r="9" fill="var(--owl-spark)"/><rect x="100" y="30" width="8" height="5" rx="1.5" fill="var(--owl-body)"/>
    <path d="M104 6v-4M90 12l-3-3M118 12l3-3" stroke="var(--owl-spark)" stroke-width="2.5" stroke-linecap="round"/></g>`,
  // радуется успеху: глаза-дуги, крылья вверх, звёздочки
  joy: () => `${BODY('happy')}<path class="owl-wave" d="M28 64q-16-6-18-24q14 6 20 18z" fill="var(--owl-wing)"/><path class="owl-wave r" d="M92 64q16-6 18-24q-14 6-20 18z" fill="var(--owl-wing)"/>
    <g class="owl-prop" fill="var(--owl-spark)"><path d="M14 18l2.5 6 6 2.5-6 2.5-2.5 6-2.5-6-6-2.5 6-2.5z"/><path d="M106 12l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/></g>`,
  // проводит опыт: колба в крыле
  lab: () => `${BODY('open')}${WING_L}${WING_R}
    <g class="owl-prop"><path d="M92 70h12M95 70v10l-8 16a4 4 0 0 0 3.5 6h15a4 4 0 0 0 3.5-6l-8-16V70" fill="var(--surface)" stroke="var(--owl-ink)" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M89 92h22l3 6a4 4 0 0 1-3.5 4h-15a4 4 0 0 1-3.5-4z" fill="var(--owl-spark)"/><circle class="bubble" cx="99" cy="86" r="2.5" fill="var(--owl-spark)"/></g>`,
};

/** Маскот: owl('hint', 96). Эмоции: think, hint, joy, lab. */
export const owl = (mood = 'hint', size = 96, label = '') =>
  svg(MOODS[mood] ? MOODS[mood]() : MOODS.hint(), '0 0 120 120', `owl owl-${mood}`, label).replace('<svg ', `<svg width="${size}" height="${size}" `);

// ---------- обложки предметов ----------
const COVER = {
  history: '<path d="M20 44l20-12 20 12z" fill="currentColor"/><path d="M24 46h32v4H24zM26 52h4v14h-4zM38 52h4v14h-4zM50 52h4v14h-4zM22 68h36v4H22z" fill="currentColor"/><circle cx="40" cy="24" r="4" fill="currentColor" opacity=".6"/>',
  physics: '<circle cx="40" cy="44" r="5" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="3"><ellipse cx="40" cy="44" rx="22" ry="9"/><ellipse cx="40" cy="44" rx="22" ry="9" transform="rotate(60 40 44)"/><ellipse cx="40" cy="44" rx="22" ry="9" transform="rotate(-60 40 44)"/></g>',
  algebra: '<text x="40" y="54" text-anchor="middle" font-size="30" font-style="italic" font-weight="700" fill="currentColor" font-family="Georgia,serif">x²</text><path d="M18 64h44" stroke="currentColor" stroke-width="3" stroke-linecap="round" opacity=".5"/>',
  geometry: '<path d="M18 64L40 24l22 40z" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round"/><circle cx="40" cy="50" r="9" fill="none" stroke="currentColor" stroke-width="3" opacity=".6"/>',
  biology: '<path d="M22 62C22 38 40 24 60 24c0 22-14 38-38 38z" fill="currentColor"/><path d="M24 60c10-10 20-20 30-30" stroke="var(--surface)" stroke-width="3" stroke-linecap="round"/>',
  chemistry: '<path d="M33 22h14M36 22v14L24 58a5 5 0 0 0 4.5 7h23a5 5 0 0 0 4.5-7L44 36V22" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round"/><path d="M28 52h24l4 7a4 4 0 0 1-4 5H28a4 4 0 0 1-4-5z" fill="currentColor"/>',
  geography: '<circle cx="40" cy="44" r="21" fill="none" stroke="currentColor" stroke-width="3.5"/><path d="M19 44h42M40 23c-9 12-9 30 0 42M40 23c9 12 9 30 0 42" fill="none" stroke="currentColor" stroke-width="2.5"/>',
  other: '<rect x="22" y="26" width="36" height="38" rx="4" fill="none" stroke="currentColor" stroke-width="3.5"/><path d="M30 38h20M30 46h20M30 54h12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
};
/** Обложка предмета: значок на цветной плашке, цвет — var(--subj-<id>). */
export const subjectCover = (id, size = 56) =>
  `<span class="cover subj-${COVER[id] ? id : 'other'}" aria-hidden="true">${svg(COVER[id] || COVER.other, '0 0 80 88', '').replace('<svg ', `<svg width="${size}" height="${size}" `)}</span>`;

// ---------- значки разделов ----------
const ICON = {
  sova: '<circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="12" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><path d="M11 15l1 2 1-2z" fill="currentColor"/><path d="M6 6l2 3M18 6l-2 3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  explore: '<circle cx="5" cy="12" r="2.5" fill="currentColor"/><circle cx="19" cy="6" r="2.5" fill="currentColor"/><circle cx="19" cy="18" r="2.5" fill="currentColor"/><path d="M7 11l9-4M7 13l9 4" stroke="currentColor" stroke-width="2"/>',
  build: '<path d="M4 4h7v7H4zM13 13h7v7h-7z" fill="currentColor"/><path d="M13 4h7v7h-7zM4 13h7v7H4z" fill="none" stroke="currentColor" stroke-width="2"/>',
  sandbox: '<path d="M12 3a6 6 0 0 0-4 10.5V17h8v-3.5A6 6 0 0 0 12 3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 20h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  labs: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M7 15h10l2 3H5z" fill="currentColor"/>',
  library: '<path d="M4 4h4v16H4zM10 4h4v16h-4z" fill="currentColor"/><path d="M16 5l3.5-1 3 15.5-3.5 1z" fill="currentColor" opacity=".6"/>',
  connect: '<rect x="7" y="2" width="10" height="20" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 18h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  rocket: '<path d="M12 2c3.5 1.6 6 5.3 6 9.5 0 1.3-.2 2.5-.6 3.6L15 18H9l-2.4-2.9A10.4 10.4 0 0 1 6 11.5C6 7.3 8.5 3.6 12 2z" fill="currentColor"/><circle cx="12" cy="10" r="2" fill="var(--surface)"/><path d="M9 19l-2 3h3l2-2 2 2h3l-2-3" fill="currentColor" opacity=".7"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" fill="none" stroke="currentColor" stroke-width="2"/>',
  usb: '<path d="M9 2h6v6H9z" fill="none" stroke="currentColor" stroke-width="2"/><rect x="7" y="8" width="10" height="14" rx="2" fill="currentColor"/>',
  hotspot: '<circle cx="12" cy="17" r="2" fill="currentColor"/><path d="M8 13a6 6 0 0 1 8 0M5 10a10 10 0 0 1 14 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M2 18h20" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  qr: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM18 14h3v2M14 19v2h2" fill="currentColor"/>',
  teacher: '<circle cx="12" cy="7" r="4" fill="currentColor"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="currentColor"/>',
  pin: '<rect x="5" y="10" width="14" height="11" rx="2" fill="currentColor"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/>',
  ai: '<path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z" fill="currentColor"/>',
};
export const icon = (name, size = 22) => svg(ICON[name] || ICON.ai, '0 0 24 24', 'ico').replace('<svg ', `<svg width="${size}" height="${size}" `);

// ---------- бейджи «Тетради открытий» ----------
const BADGE = {
  explorer: '<path d="M24 14h8M26 14v8l-7 13a3 3 0 0 0 2.6 4.5h12.8A3 3 0 0 0 37 35l-7-13v-8" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>',
  predictor: '<circle cx="28" cy="27" r="10" fill="none" stroke="#fff" stroke-width="2.5"/><circle cx="28" cy="27" r="4" fill="#fff"/><path d="M28 12v5M28 37v5M13 27h5M38 27h5" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>',
  critic: '<circle cx="26" cy="25" r="8" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M32 31l7 7" stroke="#fff" stroke-width="3" stroke-linecap="round"/><text x="26" y="29" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">?</text>',
  builder: '<circle cx="18" cy="20" r="4" fill="#fff"/><circle cx="38" cy="20" r="4" fill="#fff"/><circle cx="28" cy="36" r="4" fill="#fff"/><path d="M21 22l5 11M35 22l-5 11M22 20h12" stroke="#fff" stroke-width="2"/>',
};
export const badge = (id, on = true, size = 56) => svg(
  `<path d="M28 2l7 5h8l3 8 6 6-3 8 3 8-6 6-3 8h-8l-7 5-7-5h-8l-3-8-6-6 3-8-3-8 6-6 3-8h8z" class="badge-bg b-${id}"/>${BADGE[id] || ''}`,
  '0 0 56 56', `badge-ico${on ? '' : ' off'}`).replace('<svg ', `<svg width="${size}" height="${size}" `);
