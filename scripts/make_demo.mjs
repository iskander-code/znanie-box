// Видео-демонстрация «как живая запись экрана»: курсор, клики, набор текста — без веб-камеры и субтитров.
// Блоки — scripts/video/demo-blocks.mjs, текст для озвучки — docs/video/ТЕКСТ_ДЕМО.md (те же номера).
//
//   node scripts/make_demo.mjs                              — запись экрана + сборка ролика (без голоса)
//   node scripts/make_demo.mjs --render --voice <папка>     — пересобрать с голосом: 01.m4a … 18.m4a
//   … --target 180                                           — уложить ролик в 180 с (плотные паузы, подгонка, речь до 1,08×)
//   … --fit                                                 — подогнать картинку под голос: ускорить (до 2×) блоки, где экран идёт молча
//
// Если голос в блоке длиннее картинки, последний кадр блока придерживается — речь и экран не расходятся.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync, statSync, readdirSync, copyFileSync, rmSync, createReadStream } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { BLOCKS } from './video/demo-blocks.mjs';
import { defragment } from './video/defrag-mp4.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs', 'video');
const BUILD = join(OUT, 'build', 'demo');
const FRAMES = join(BUILD, 'frames');
const APP = 8012, STATIC = 8013, CDP = 9335;
const renderOnly = process.argv.includes('--render');
const vi = process.argv.indexOf('--voice');
const VOICE = vi > 0 ? resolve(process.argv[vi + 1]) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[демо]', ...a);
mkdirSync(FRAMES, { recursive: true });

// Текст блоков → минимальная длительность (спокойное чтение ≈ 2,2 слова/с).
const TEXT = readFileSync(join(OUT, 'ТЕКСТ_ДЕМО.md'), 'utf8');
const SAY = Object.fromEntries([...TEXT.matchAll(/\*\*(\d\d)\*\*[^\n]*\n\n> ([^\n]+)/g)].map((m) => [Number(m[1]), m[2]]));
const minSec = (n) => (SAY[n] ? SAY[n].split(/\s+/).length / 2.2 + 1.2 : 4);

// ---------- статический сервер (с Range — нужен для перемотки) ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.css': 'text/css',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.oga': 'audio/ogg', '.webm': 'audio/webm', '.flac': 'audio/flac', '.mp4': 'video/mp4' };
let uploaded = null;
const statics = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/upload') {
    const parts = []; req.on('data', (d) => parts.push(d));
    req.on('end', () => { uploaded = join(OUT, 'Znanie_v_korobke_demo_ekran.mp4'); writeFileSync(uploaded, Buffer.concat(parts)); res.end('ok'); });
    return;
  }
  const f = join(ROOT, decodeURIComponent(url.pathname));
  if (!f.startsWith(ROOT) || !existsSync(f) || statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
  const size = statSync(f).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  res.setHeader('Content-Type', MIME[extname(f).toLowerCase()] || 'application/octet-stream'); res.setHeader('Accept-Ranges', 'bytes');
  if (m) { const a = m[1] ? +m[1] : 0, b = m[2] ? +m[2] : size - 1; res.statusCode = 206; res.setHeader('Content-Range', `bytes ${a}-${b}/${size}`); res.setHeader('Content-Length', b - a + 1); return createReadStream(f, { start: a, end: b }).pipe(res); }
  res.setHeader('Content-Length', size); createReadStream(f).pipe(res);
});
await new Promise((r) => statics.listen(STATIC, '127.0.0.1', r));

// ---------- браузер ----------
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((b) => existsSync(b));
const browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'znanie-demo-browser-'))}`, '--window-size=1920,1080',
  '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--disable-features=Translate', 'about:blank'], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) { try { wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()).webSocketDebuggerUrl; } catch { await sleep(200); } }
const ws = new WebSocket(wsUrl); await new Promise((r) => (ws.onopen = r));
let mid = 0; const wait = new Map(); const handlers = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { const { ok, bad } = wait.get(m.id); wait.delete(m.id); m.error ? bad(new Error(m.error.message)) : ok(m.result); } else if (m.method) handlers.forEach((h) => h(m)); };
const send = (method, params = {}, sessionId) => new Promise((ok, bad) => { const id = ++mid; wait.set(id, { ok, bad }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
const page = (m, p) => send(m, p, sid);
await page('Page.enable'); await page('Runtime.enable');
await page('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
const evalJS = async (expr) => { const r = await page('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };

let py = null;
try {
  if (!renderOnly) await capture();
  await render();
} finally { browser.kill(); py?.kill(); statics.close(); }

// ---------- запись экрана ----------
async function capture() {
  const data = mkdtempSync(join(tmpdir(), 'znanie-demo-'));
  py = spawn(process.platform === 'win32' ? 'python' : 'python3', [join(ROOT, 'server', 'server.py'), '--port', String(APP)],
    { env: { ...process.env, ZNANIE_DATA: data, PYTHONIOENCODING: 'utf-8' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${APP}/api/health`)).ok) break; } catch { /* запускается */ } await sleep(300); }
  const BASE = `http://127.0.0.1:${APP}/`;
  const book = join(data, 'География_8_класс.txt');
  writeFileSync(book, `География 8 класс

§ 1. Реки Казахстана
Крупнейшие реки Казахстана — Иртыш, Сырдарья, Или и Урал. Реки питаются талыми снегами и ледниками, поэтому весной уровень воды в них поднимается. Летом в жару и засуху многие малые реки мелеют, а некоторые пересыхают. Воду рек используют для орошения полей, поэтому важно расходовать её бережно.

§ 2. Озёра и моря
Аральское море было четвёртым по площади озером мира. Из-за забора воды Амударьи и Сырдарьи на орошение хлопка море сильно обмелело и разделилось на части. Вода стала солёной, рыба исчезла, а ветер разносит соль с высохшего дна. Сейчас северную часть моря восстанавливают с помощью Кокаральской плотины.

§ 3. Климат и вода
Климат Казахстана резко континентальный: жаркое лето и холодная зима. Осадков мало, поэтому вода — главный ресурс для сельского хозяйства. Засуха снижает урожай и уровень воды в реках и водохранилищах.
`, 'utf8');
  rmSync(FRAMES, { recursive: true, force: true }); mkdirSync(FRAMES, { recursive: true });

  // помощник режиссёра в каждой странице: курсор, плавные движения, клики, набор текста
  await page('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.port === '${APP}' && !sessionStorage.getItem('demo-prep')) { localStorage.clear(); localStorage.setItem('theme','dark'); localStorage.setItem('lang','ru'); sessionStorage.setItem('demo-prep','1'); }
    window.__d = (() => {
      const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
      const rnd = (a, b) => a + Math.random() * (b - a);
      // Курсор «как рукой»: дуги вместо прямых, быстрый разгон и плавное торможение, лёгкий перелёт мимо цели,
      // дрожание руки и блуждание рядом с последней точкой, пока ничего не происходит.
      let base = JSON.parse(sessionStorage.getItem('demo-cur') || '[960,600]'), pos = base.slice(), anchor = base.slice(), cur;
      let busy = 0, wob = 0, nextWander = performance.now() + 1500;
      const ph = [rnd(0, 6), rnd(0, 6), rnd(0, 6), rnd(0, 6)];
      const bez = (a, c1, c2, b, k) => { const u = 1 - k; return u * u * u * a + 3 * u * u * k * c1 + 3 * u * k * k * c2 + k * k * k * b; };
      function glide(to, ms, overshoot) {
        const from = base.slice(), dx = to[0] - from[0], dy = to[1] - from[1], dist = Math.hypot(dx, dy) || 1;
        const nx = -dy / dist, ny = dx / dist, bend = rnd(0.12, 0.32) * dist * (Math.random() < 0.5 ? -1 : 1);
        const c1 = [from[0] + dx * rnd(0.2, 0.35) + nx * bend, from[1] + dy * rnd(0.2, 0.35) + ny * bend];
        const c2 = [from[0] + dx * rnd(0.65, 0.85) + nx * bend * rnd(0.2, 0.6), from[1] + dy * rnd(0.65, 0.85) + ny * bend * rnd(0.2, 0.6)];
        const over = overshoot && dist > 120 ? rnd(6, 16) : 0, end = [to[0] + dx / dist * over, to[1] + dy / dist * over];
        const curve = (k) => 1 - Math.pow(1 - k, 2.6); // быстрый разгон, долгое торможение
        return new Promise((ok) => {
          const t0 = performance.now();
          const step = () => {
            const k = Math.min(1, (performance.now() - t0) / ms), e = curve(k);
            base = [bez(from[0], c1[0], c2[0], end[0], e), bez(from[1], c1[1], c2[1], end[1], e)];
            if (k < 1) return requestAnimationFrame(step);
            if (!over) return ok();
            const s0 = base.slice(), t1 = performance.now();
            const settle = () => { const q = Math.min(1, (performance.now() - t1) / 160), e2 = 1 - Math.pow(1 - q, 3); base = [s0[0] + (to[0] - s0[0]) * e2, s0[1] + (to[1] - s0[1]) * e2]; q < 1 ? requestAnimationFrame(settle) : ok(); };
            settle();
          };
          step();
        });
      }
      // постоянный цикл: дрожание и блуждание поверх базовой точки
      const life = () => {
        const t = performance.now() / 1000;
        wob += ((busy ? 0.25 : 1) - wob) * 0.04;
        const jx = (Math.sin(t * 1.3 + ph[0]) * 5 + Math.sin(t * 2.9 + ph[1]) * 2.2 + Math.sin(t * 11 + ph[2]) * 0.5) * wob;
        const jy = (Math.sin(t * 1.1 + ph[2]) * 3.5 + Math.sin(t * 3.4 + ph[3]) * 1.8 + Math.sin(t * 13 + ph[0]) * 0.5) * wob;
        pos = [base[0] + jx, base[1] + jy];
        if (cur) place();
        if (!busy && performance.now() > nextWander) {
          nextWander = performance.now() + rnd(1800, 3600);
          busy++; glide([anchor[0] + rnd(-55, 55), anchor[1] + rnd(-35, 35)], rnd(500, 900), false).then(() => busy--);
        }
        requestAnimationFrame(life);
      };
      requestAnimationFrame(life);
      const ensure = () => {
        if (cur && document.body.contains(cur)) return cur;
        cur = document.createElement('div');
        cur.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:34px;height:34px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.5))';
        cur.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34"><path d="M3 2l7 19 2.6-7.4L20 11z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
        document.body.appendChild(cur); place(); return cur;
      };
      const place = () => { cur.style.transform = 'translate(' + pos[0] + 'px,' + pos[1] + 'px)'; sessionStorage.setItem('demo-cur', JSON.stringify(base)); };
      const find = (sel) => {
        const m = /^(.*):contains\\((.*)\\)$/.exec(sel);
        const el = m ? [...document.querySelectorAll(m[1])].find((e) => e.textContent.includes(m[2])) : document.querySelector(sel);
        if (!el) throw new Error('нет элемента ' + sel);
        return el;
      };
      // точка внутри элемента — не строго в центре, как у человека
      const center = (el) => { const r = el.getBoundingClientRect(); const cx = r.left + Math.min(r.width / 2, 160), cy = r.top + Math.min(r.height / 2, 40);
        return [cx + rnd(-1, 1) * Math.min(r.width * 0.22, 50), cy + rnd(-1, 1) * Math.min(r.height * 0.18, 10)]; };
      const anim = (ms, f) => new Promise((ok) => { const t0 = performance.now(); const step = () => { const k = Math.min(1, (performance.now() - t0) / ms); f(ease(k)); k < 1 ? requestAnimationFrame(step) : ok(); }; step(); });
      async function into(el) { const r = el.getBoundingClientRect(); if (r.top < 90 || r.bottom > innerHeight - 60) await scroll(el, 900); }
      async function move(sel, ms) {
        ensure(); const el = typeof sel === 'string' ? find(sel) : sel; await into(el);
        const to = center(el), dist = Math.hypot(to[0] - base[0], to[1] - base[1]);
        const dur = (ms || Math.min(1300, 320 + dist * 0.55)) * rnd(0.85, 1.15);
        busy++;
        try { await glide(to, dur, true); } finally { busy--; }
        anchor = to.slice(); nextWander = performance.now() + rnd(900, 2200);
      }
      function ripple() {
        const r = document.createElement('div');
        r.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;left:' + (pos[0] - 18) + 'px;top:' + (pos[1] - 18) + 'px;width:36px;height:36px;border-radius:50%;background:rgba(249,115,22,.55);transition:transform .45s,opacity .45s';
        document.body.appendChild(r); requestAnimationFrame(() => { r.style.transform = 'scale(2.2)'; r.style.opacity = '0'; }); setTimeout(() => r.remove(), 500);
      }
      async function click(sel, o = {}) {
        await move(sel, o.ms || 800); const el = find(sel);
        ripple(); await new Promise((r) => setTimeout(r, 160));
        if (o.double) { ripple(); await new Promise((r) => setTimeout(r, 160)); }
        el.focus?.(); el.click();
      }
      async function type(sel, text) {
        await click(sel, { ms: 700 }); const el = find(sel);
        // пока печатаем, рука отводит мышь чуть в сторону
        busy++; glide([base[0] + rnd(30, 80), base[1] + rnd(25, 60)], rnd(450, 700), false).then(() => { busy--; anchor = base.slice(); });
        el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true }));
        for (const ch of text) { el.value += ch; el.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 55 + Math.random() * 70)); }
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      async function select(sel, i) { await move(sel, 600); const el = find(sel); el.selectedIndex = i === 'last' ? el.options.length - 1 : i; el.dispatchEvent(new Event('change', { bubbles: true })); ripple(); await new Promise((r) => setTimeout(r, 400)); }
      async function scroll(target, ms = 1200) {
        const y0 = scrollY;
        const y1 = typeof target === 'number' ? y0 + target : y0 + (typeof target === 'string' ? find(target) : target).getBoundingClientRect().top - innerHeight * 0.3;
        const max = document.documentElement.scrollHeight - innerHeight, to = Math.max(0, Math.min(max, y1));
        const drift = rnd(-40, 40);
        busy++; glide([base[0] + drift, base[1] + rnd(-25, 25)], ms * 0.9, false).then(() => { busy--; anchor = base.slice(); });
        await anim(ms, (k) => scrollTo(0, y0 + (to - y0) * k));
      }
      addEventListener('DOMContentLoaded', () => { try { ensure(); } catch {} });
      return { move, click, type, select, scroll, ensure };
    })();` });

  const frames = [];
  let n = 0;
  handlers.push((m) => {
    if (m.method !== 'Page.screencastFrame' || m.sessionId !== sid) return;
    const name = `${String(++n).padStart(6, '0')}.jpg`;
    writeFileSync(join(FRAMES, name), Buffer.from(m.params.data, 'base64'));
    frames.push({ f: name, t: m.params.metadata.timestamp });
    page('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
  });

  let nav = 0, skips = [];
  const call = (fn, ...args) => { while (args.length && args[args.length - 1] === undefined) args.pop(); return evalJS(`__d.ensure(); return __d.${fn}(...${JSON.stringify(args)})`); };
  const d = {
    wait: (ms) => sleep(ms),
    slide: async (name) => { await page('Page.navigate', { url: `http://127.0.0.1:${STATIC}/scripts/video/frames.html?slide=${name}` }); await sleep(700); await evalJS('__d.ensure()'); },
    app: async (route, o = {}) => {
      const url = await evalJS('return location.href');
      if (o.keep && url.startsWith(BASE)) { await evalJS(`location.hash = ${JSON.stringify(route)}`); await sleep(900); return; }
      await page('Page.navigate', { url: `${BASE}?v=${++nav}${route}` }); await sleep(2200); await evalJS('__d.ensure()');
    },
    move: (sel, ms) => call('move', sel, ms),
    click: (sel, o) => call('click', sel, o || {}),
    type: (sel, text) => call('type', sel, text),
    select: (sel, i) => call('select', sel, i),
    scroll: (t, ms) => call('scroll', t, ms),
    js: (expr) => evalJS(expr),
    until: async (expr, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await evalJS(`return !!(${expr})`)) return; await sleep(300); } },
    // долгое ожидание (ответ нейросети): ждём по-настоящему, а в ролике оставляем 2 с начала и 3 с конца
    waitCut: async (appear, gone, ms = 120000) => {
      const t0 = Date.now(); while (Date.now() - t0 < 5000 && !(await evalJS(`return !!(${appear})`))) await sleep(150);
      const t1 = Date.now() / 1000; while (Date.now() / 1000 - t1 < ms / 1000 && !(await evalJS(`return !!(${gone})`))) await sleep(300);
      const t2 = Date.now() / 1000; if (t2 - t1 > 6) skips.push([t1 + 2, t2 - 3]);
    },
    upload: async (sel) => {
      const { result } = await page('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)})` });
      await page('DOM.setFileInputFiles', { files: [book], objectId: result.objectId });
    },
  };

  await page('Page.navigate', { url: `http://127.0.0.1:${STATIC}/scripts/video/frames.html?slide=title` }); await sleep(1200);
  await page('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  const blocks = [];
  for (const b of BLOCKS) {
    const start = Date.now() / 1000; skips = [];
    try { await b.run(d); } catch (e) { log(`  ! блок ${b.n}: ${e.message}`); }
    const cut = () => skips.reduce((x, [a, z]) => x + z - a, 0);
    const need = minSec(b.n) - (Date.now() / 1000 - start - cut());
    if (need > 0) await sleep(need * 1000);
    blocks.push({ n: b.n, title: b.title, start, end: Date.now() / 1000, skips });
    log(`  ✓ ${String(b.n).padStart(2, '0')} ${b.title} — ${(Date.now() / 1000 - start - cut()).toFixed(1)} с${skips.length ? ` (вырезано ожидание ${cut().toFixed(0)} с)` : ''}`);
  }
  await page('Page.stopScreencast');
  await sleep(300);
  writeFileSync(join(BUILD, 'capture.json'), JSON.stringify({ frames, blocks }));
  log(`кадров: ${frames.length}`);
}

// ---------- сборка ролика (с голосом, если есть) ----------
async function render() {
  const cap = JSON.parse(readFileSync(join(BUILD, 'capture.json'), 'utf8'));
  const audio = {};
  if (VOICE) {
    mkdirSync(join(BUILD, 'voice'), { recursive: true });
    for (const f of existsSync(VOICE) ? readdirSync(VOICE) : []) {
      const num = Number(f.match(/^\d+/)?.[0]); const ext = extname(f).toLowerCase();
      if (num && MIME[ext]?.startsWith('audio/')) { copyFileSync(join(VOICE, f), join(BUILD, 'voice', `${num}${ext}`)); audio[num] = `/docs/video/build/demo/voice/${num}${ext}`; }
    }
    log(`голос: ${Object.keys(audio).length} из ${cap.blocks.length} блоков`);
  }
  writeFileSync(join(BUILD, 'render.json'), JSON.stringify({ ...cap, audio, fit: process.argv.includes('--fit'), target: Number(process.argv[process.argv.indexOf('--target') + 1]) || 0, frameBase: '/docs/video/build/demo/frames/' }));
  log('сборка ролика (в реальном времени)…');
  await page('Page.navigate', { url: `http://127.0.0.1:${STATIC}/scripts/video/demo-player.html?m=/docs/video/build/demo/render.json` });
  for (;;) {
    await sleep(3000);
    const t = await evalJS('return document.title') || '';
    if (/^done|^error/.test(t)) { log(t); break; }
    process.stdout.write(`\r[демо] ${t}      `);
  }
  if (uploaded) {
    const r = defragment(readFileSync(uploaded)); if (r) writeFileSync(uploaded, r.file);
    log(`готово: ${uploaded} — ${(statSync(uploaded).size / 1e6).toFixed(1)} МБ`);
    const tl = JSON.parse(await evalJS('return JSON.stringify(window.timeline || [])'));
    writeFileSync(join(BUILD, 'timeline.json'), JSON.stringify(tl));
  }
}
