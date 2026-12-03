// Демонстрация «как в живой записи»: 18 блоков, по одному на абзац из docs/video/ТЕКСТ_ДЕМО.md.
// Каждый блок — что происходит на экране (курсор, клики, набор текста). Длительность блока —
// не меньше, чем нужно, чтобы прочитать его абзац спокойно (≈ 2,2 слова в секунду).
// d — помощник режиссёра (см. make_demo.mjs): slide, app, move, click, type, scroll, wait, upload.

export const BLOCKS = [
  { n: 1, title: 'Знакомство и первая проблема', run: async (d) => {
    await d.slide('title'); await d.wait(4500);
    await d.slide('problem'); await d.wait(1500);
    await d.move('.card:nth-child(2)', 1200); await d.wait(2500);
  } },
  { n: 2, title: 'Нет интернета, факты без связей', run: async (d) => {
    await d.move('.card:nth-child(1)', 1000); await d.wait(5000);
    await d.move('.card:nth-child(3)', 1000); await d.wait(5000);
    await d.slide('box'); await d.wait(1000);
  } },
  { n: 3, title: 'Скачиваем архив', run: async (d) => {
    await d.slide('folder'); await d.wait(800);
    await d.move('.note', 1200); await d.wait(3000);
    await d.move('.addr', 1000);
  } },
  { n: 4, title: 'Открываем установщик', run: async (d) => {
    await d.move('li.pick', 1200); await d.wait(800);
    await d.click('li.pick', { double: true }); await d.wait(1200);
  } },
  { n: 5, title: 'Выбор языка', run: async (d) => {
    await d.slide('console-lang'); await d.wait(4000);
    await d.slide('console-checks'); await d.wait(2500);
    await d.slide('console-qr');
  } },
  { n: 6, title: 'Разделы для ученика', run: async (d) => {
    await d.app('#/'); await d.wait(1500);
    for (const v of ['sova', 'explore', 'build']) { await d.move(`#main-nav [data-view=${v}]`, 900); await d.wait(1600); }
    await d.click('#main-nav [data-view=build]'); await d.wait(1800);
    await d.scroll(450, 1500); await d.wait(1500);
  } },
  { n: 7, title: 'Своя карта: «Засуха»', run: async (d) => {
    await d.click('#main-nav [data-view=sandbox]'); await d.wait(1500);
    await d.type('[data-sb-input=title]', 'Почему мелеют реки?');
    await d.type('[data-sb-form=node] [name=label]', 'Засуха'); await d.click('[data-sb-form=node] button'); await d.wait(1200);
    await d.type('[data-sb-form=node] [name=label]', 'Уровень воды в реке'); await d.click('[data-sb-form=node] button'); await d.wait(1500);
    await d.select('[data-sb-form=edge] [name=from]', 0); await d.type('[data-sb-form=edge] [name=label]', 'вызывает');
    await d.select('[data-sb-form=edge] [name=to]', 1); await d.select('[data-sb-form=edge] [name=sign]', 1);
    await d.click('[data-sb-form=edge] button'); await d.wait(2500);
    await d.scroll('.sb-send', 1500); await d.wait(600);
    await d.type('[data-sb-form=send] [name=name]', 'Искандер'); await d.wait(500);
    await d.click('[data-sb-form=send] button.primary'); await d.wait(2000);
  } },
  { n: 8, title: 'Опыты', run: async (d) => {
    await d.click('#main-nav [data-view=labs]'); await d.wait(1500);
    await d.scroll(500, 2500); await d.wait(1200);
    await d.move('.cards .card:nth-child(5)', 1000);
  } },
  { n: 9, title: 'Вопрос Сове', run: async (d) => {
    await d.click('#main-nav [data-view=sova]'); await d.wait(1000);
    await d.type('[data-form=chat] [name=q]', 'Почему высохло Аральское море?');
    await d.click('[data-form=chat] button'); await d.waitCut('document.querySelector("#messages .typing, .typing")', '!document.querySelector(".typing")');
    await d.wait(800); await d.move('.msg.assistant:last-of-type', 1000); await d.wait(1500); await d.move('button:contains(Объясни)', 900);
  } },
  { n: 10, title: 'Библиотека', run: async (d) => {
    await d.click('#main-nav [data-view=library]'); await d.wait(1500);
    await d.scroll(450, 2500); await d.wait(1000);
  } },
  { n: 11, title: 'Кабинет учителя, PIN', run: async (d) => {
    await d.click('#main-nav [data-view=teacher]'); await d.wait(1200);
    await d.type('#pin', '2026'); await d.wait(300);
    await d.js(`document.getElementById('pin').form.requestSubmit()`); await d.wait(1500);
    await d.app('#/teacher/settings', { keep: true }); await d.wait(800);
    await d.scroll('[data-form=pin-change]', 1500); await d.move('[data-form=pin-change] [name=new]', 900);
  } },
  { n: 12, title: 'Выбор нейросети', run: async (d) => {
    await d.scroll('h3:contains(Какая нейросеть)', 1500); await d.wait(1500);
    await d.move('h3:contains(Какая нейросеть)', 1000); await d.wait(3000);
    await d.scroll(300, 1500);
  } },
  { n: 13, title: 'Аналитика класса', run: async (d) => {
    await d.click('#tab-analytics'); await d.wait(2000);
    await d.scroll(350, 2000);
  } },
  { n: 14, title: 'Работы учеников', run: async (d) => {
    await d.click('#tab-works'); await d.wait(1800);
    await d.click('[data-sb=w-open]'); await d.wait(2000);
  } },
  { n: 15, title: 'Оценка и отзыв', run: async (d) => {
    await d.scroll('[data-sb-form=review]', 1000);
await d.type('[data-sb-form=review] [name=grade]', '5');
    await d.type('[data-sb-form=review] [name=comment]', 'Хорошая карта! Подумай, что ещё вызывает засуху.');
    await d.click('[data-sb-form=review] button'); await d.wait(1200);
  } },
  { n: 16, title: 'Конструктор схем', run: async (d) => {
    await d.click('#tab-schemes'); await d.wait(2000);
    await d.scroll(400, 1800);
  } },
  { n: 17, title: 'Загрузка материалов', run: async (d) => {
    await d.click('#tab-import'); await d.wait(1500);
    await d.move('label:has(#imp-files)', 900); await d.upload('#imp-files');
    await d.until('document.querySelector(".imp-card.ready")', 30000);
    await d.scroll('.imp-card.ready', 1500); await d.js(`document.querySelector('.imp-topics')?.setAttribute('open','')`);
  } },
  { n: 18, title: 'Спасибо', run: async (d) => {
    await d.slide('outro'); await d.wait(6000);
  } },
];
