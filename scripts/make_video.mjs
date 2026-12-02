// Видеопрезентация «Знание в коробке»: настоящие экраны приложения + туториал установки + озвучка.
//
//   node scripts/make_video.mjs              — всё: кадры, озвучка, запись видео (≈ длина ролика)
//   node scripts/make_video.mjs --frames     — только кадры (проверить картинку)
//   node scripts/make_video.mjs --reuse --voice docs/video/voice — записать ролик заново с живым голосом:
//       файлы 01.mp3 … 28.mp3 (или wav/m4a/ogg/opus), номер = номер сцены в docs/video/ТЕКСТ_ОЗВУЧКИ.md.
//       Тишина в начале и в конце обрезается, громкость выравнивается. Нет файла — остаётся синтезированный голос.
//
// Что делает: запускает Коробку с ВРЕМЕННОЙ папкой данных (ZNANIE_DATA — данные школы не трогаются),
// снимает экраны через Edge/Chrome (протокол DevTools), озвучивает текст голосом Windows (ru-RU),
// собирает ролик 1920×1080 с субтитрами в браузере (MediaRecorder) и пишет docs/video/.
// Без ffmpeg и внешних библиотек.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, statSync, readdirSync, copyFileSync } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { SCENES, CHAPTERS } from './video/scenes.mjs';
import { defragment } from './video/defrag-mp4.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs', 'video');
const BUILD = join(OUT, 'build');
const APP = 8010, STATIC = 8011, CDP = 9333;
const onlyFrames = process.argv.includes('--frames');
const reuse = process.argv.includes('--reuse'); // кадры и озвучка уже есть — только записать ролик заново
const voiceArg = process.argv.indexOf('--voice');
const VOICE = voiceArg > 0 ? resolve(process.argv[voiceArg + 1] || join('docs', 'video', 'voice')) : null; // папка с живой озвучкой
mkdirSync(BUILD, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[видео]', ...a);

// ---------- статический сервер: кадры, звук, приём готового ролика ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.oga': 'audio/ogg', '.webm': 'audio/webm', '.flac': 'audio/flac', '.css': 'text/css', '.svg': 'image/svg+xml' };
let uploaded = null;
const statics = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/upload') {
    const parts = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', () => {
      const file = join(OUT, `Znanie_v_korobke_video.${url.searchParams.get('ext') || 'webm'}`);
      writeFileSync(file, Buffer.concat(parts));
      uploaded = file;
      res.end('ok');
    });
    return;
  }
  const file = join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
});
await new Promise((r) => statics.listen(STATIC, '127.0.0.1', r));

// ---------- Коробка с временными данными ----------
const data = mkdtempSync(join(tmpdir(), 'znanie-video-'));
const py = spawn(process.platform === 'win32' ? 'python' : 'python3', [join(ROOT, 'server', 'server.py'), '--port', String(APP)],
  { env: { ...process.env, ZNANIE_DATA: data, PYTHONIOENCODING: 'utf-8' }, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${APP}/api/health`)).ok) break; } catch { /* ещё запускается */ } await sleep(300); }
const BASE = `http://127.0.0.1:${APP}/`;
const api = async (path, body, token) => (await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Teacher-Token': token } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
const token = (await api('api/teacher/login', { pin: '2026' })).token;

// ---------- браузер ----------
const BROWSERS = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'];
const exe = BROWSERS.find((b) => existsSync(b));
const profile = mkdtempSync(join(tmpdir(), 'znanie-video-browser-'));
const browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--window-size=1920,1080', '--hide-scrollbars',
  '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--disable-features=Translate', 'about:blank'], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) { try { wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()).webSocketDebuggerUrl; } catch { await sleep(200); } }

class CDPSession {
  constructor(url) { this.ws = new WebSocket(url); this.id = 0; this.wait = new Map(); this.handlers = []; }
  async open() {
    await new Promise((r) => { this.ws.onopen = r; });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.wait.has(m.id)) { const { ok, bad } = this.wait.get(m.id); this.wait.delete(m.id); m.error ? bad(new Error(m.error.message)) : ok(m.result); }
      else if (m.method) this.handlers.forEach((h) => h(m));
    };
    return this;
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((ok, bad) => this.wait.set(id, { ok, bad }));
  }
}
const cdp = await new CDPSession(wsUrl).open();
const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
const page = (m, p) => cdp.send(m, p, sid);
await page('Page.enable');
await page('Runtime.enable');
const evalJS = async (expr) => (await page('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true })).result?.value;
let nav = 0;
async function go(url, waitMs = 1500) {
  // Всегда полная загрузка (уникальный параметр), а не смена #хэша: так применяются язык, фокус и подмена /api/health.
  if (url.startsWith(BASE)) url = url.replace(BASE, `${BASE}?v=${++nav}`);
  await page('Page.navigate', { url });
  await sleep(waitMs);
}
async function shot(name, { width = 1920, height = 1080, scale = 1 } = {}) {
  await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 });
  await sleep(300);
  const { data: png } = await page('Page.captureScreenshot', { format: 'png' });
  const file = join(BUILD, `${name}.png`);
  writeFileSync(file, Buffer.from(png, 'base64'));
  return file;
}
// Для страницы «Как подключить» ответ /api/health подменяется: будто Коробка раздаёт сеть по 192.168.137.1
// (адрес «Мобильного хот-спота» Windows). Сервер для записи слушает только этот компьютер.
const FAKE_BOX = `(() => { const of = window.fetch; window.fetch = async (...a) => { const r = await of(...a);
  if (String(a[0]).includes('api/health')) { const j = await r.clone().json(); j.box = true; j.lan = ['http://192.168.137.1:8000/'];
    return new Response(JSON.stringify(j), { headers: { 'Content-Type': 'application/json' } }); } return r; }; })();`;
let fakeId = null;
async function setFakeBox(on) {
  if (on && !fakeId) fakeId = (await page('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_BOX })).identifier;
  if (!on && fakeId) { await page('Page.removeScriptToEvaluateOnNewDocument', { identifier: fakeId }); fakeId = null; }
}

// ---------- подготовка данных для сцен ----------
const book = join(data, 'Физика_8_класс.txt');
writeFileSync(book, `Физика 8 класс

§ 1. Электрический ток
Электрический ток — это упорядоченное движение заряженных частиц. Сила тока показывает, какой заряд проходит через проводник за одну секунду. Её измеряют амперметром, единица силы тока — ампер. Амперметр включают в цепь последовательно с тем прибором, силу тока в котором измеряют. Направлением тока условились считать направление движения положительных зарядов.

§ 2. Напряжение
Напряжение показывает, какую работу совершает электрическое поле, перемещая единичный положительный заряд. Напряжение измеряют вольтметром, единица напряжения — вольт. Вольтметр подключают параллельно тому участку цепи, на котором измеряют напряжение. Батарейка и аккумулятор создают напряжение в цепи.

§ 3. Закон Ома
Сила тока на участке цепи прямо пропорциональна напряжению на его концах и обратно пропорциональна сопротивлению. Если сопротивление проводника увеличить при том же напряжении, сила тока уменьшится. Сопротивление зависит от длины проводника, площади его сечения и вещества.
`, 'utf8');
const work = await api('api/student-works', { name: 'Айгерім', topic: 'Почему высохло Аральское море', map: { nodes: [{ id: 'a', label: 'Забор воды на хлопок' }, { id: 'b', label: 'Уровень моря' }, { id: 'c', label: 'Солёность воды' }], edges: [{ from: 'a', to: 'b', sign: -1, label: 'снижает' }, { from: 'b', to: 'c', sign: -1, label: 'повышает' }] }, notes: 'Амударья и Сырдарья перестали доходить до моря.' });
await api(`api/teacher/works/${work.id}/review`, { comment: 'Хорошая карта! Добавь, как обмеление изменило климат Приаралья.', grade: '5' }, token);

const prep = (lang = 'ru', extra = '') => evalJS(`localStorage.clear(); localStorage.setItem('theme','light'); localStorage.setItem('lang','${lang}'); ${extra} return 1;`);
const login = `const p=document.getElementById('pin'); if(p){p.value='2026'; p.form.requestSubmit(); await new Promise(r=>setTimeout(r,1200));}`;

/** Снимок одной сцены: настраиваем состояние приложения и фотографируем экран. */
async function captureScene(s) {
  const sh = s.shot;
  if (sh.kind === 'slide') {
    await go(`http://127.0.0.1:${STATIC}/scripts/video/frames.html?slide=${sh.slide}`, 900);
    return shot(s.id);
  }
  await go(BASE + '#/', 200);
  const discoveries = sh.badges ? `localStorage.setItem('discoveries', JSON.stringify({lab:['a','b','c'],predict:['1','2','3'],ask:['1','2','3','4','5'],build:['x']}));` : '';
  const myworks = sh.feedback ? `localStorage.setItem('my-works', JSON.stringify([{token:'${work.token}',topic:'Почему высохло Аральское море',created:${Date.now() / 1000}}]));` : '';
  const focus = sh.focus ? `localStorage.setItem('focus', JSON.stringify(${JSON.stringify(sh.focus)}));` : '';
  await prep(sh.lang || 'ru', discoveries + myworks + focus);
  await setFakeBox(!!sh.box);
  if (sh.kind === 'phone') {
    await page('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await go(BASE + sh.route, 2500);
    const f = await shot(s.id, { width: 390, height: 844, scale: 2 });
    await page('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    return f;
  }
  await page('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await go(BASE + (sh.login ? '#/teacher' : sh.route), 2500);
  if (sh.login) { await evalJS(login); await go(BASE + sh.route, 2500); }
  if (sh.net) await evalJS(`const f=document.querySelector('[data-form=net]'); if(f){f.ssid.value='ZnanieBox'; f.pass.value='12345678'; f.requestSubmit(); await new Promise(r=>setTimeout(r,600));}`);
  if (sh.quickstart) await evalJS(`document.querySelector('.top .qs-btn').click(); await new Promise(r=>setTimeout(r,900));`);
  if (sh.ask) await evalJS(`const f=document.querySelector('[data-form=chat]'); f.q.value=${JSON.stringify(sh.ask)}; f.requestSubmit(); for(let i=0;i<60;i++){ await new Promise(r=>setTimeout(r,500)); if(!document.querySelector('.typing')) break; } await new Promise(r=>setTimeout(r,500));`);
  if (sh.predict || sh.run) {
    await evalJS(`document.querySelector('[data-action=scenario][data-i="0"]')?.click(); await new Promise(r=>setTimeout(r,500));
      const ta=document.querySelector('[data-action-input="text-prediction"]'); if(ta){ ta.value='Из-за забора воды море обмелеет, вода станет солонее, и рыба погибнет'; ta.dispatchEvent(new Event('input',{bubbles:true})); }
      await new Promise(r=>setTimeout(r,400));`);
  }
  if (sh.run) await evalJS(`const b=[...document.querySelectorAll('button')].find(x=>/Запустить и проверить/.test(x.textContent)); b?.click(); await new Promise(r=>setTimeout(r,7000)); document.querySelector('.debrief, .timeline')?.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,600));`);
  if (sh.upload) {
    const { result } = await page('Runtime.evaluate', { expression: `document.getElementById('imp-files')` });
    await page('DOM.setFileInputFiles', { files: [book], objectId: result.objectId });
    await evalJS(`for(let i=0;i<40;i++){ await new Promise(r=>setTimeout(r,500)); if(document.querySelector('.imp-card.ready')) break; } document.querySelector('.imp-card.ready')?.scrollIntoView({block:'center'}); document.querySelector('.imp-topics')?.setAttribute('open',''); await new Promise(r=>setTimeout(r,500));`);
  }
  if (sh.feedback) await evalJS(`await new Promise(r=>setTimeout(r,1500)); document.getElementById('my-works')?.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,500));`);
  if (sh.scroll) {
    const sel = { qr: '.qr-card', pin: '.pin-form, form', discoveries: '.discoveries' }[sh.scroll];
    const first = sh.scroll === 'qr';
    await evalJS(`const all=[...document.querySelectorAll('${sel}')]; const el=${first ? 'all[0]' : 'all.pop()'}; el?.scrollIntoView({block:'${first ? 'start' : 'center'}'}); ${first ? 'window.scrollBy(0,-150);' : ''} await new Promise(r=>setTimeout(r,500));`);
  }
  if (sh.wait) await sleep(sh.wait);
  const f = await shot(s.id);
  await setFakeBox(false);
  return f;
}

// ---------- озвучка (голос Windows ru-RU) ----------
function tts(items) {
  const list = join(BUILD, 'tts.json');
  writeFileSync(list, JSON.stringify(items), 'utf8');
  const ps = `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'ru-RU' } | Select-Object -First 1
if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }
$s.Rate = 1
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($it in (Get-Content -Raw -Encoding UTF8 '${list.replace(/\\/g, '/')}' | ConvertFrom-Json)) {
  $s.SetOutputToWaveFile($it.file, $fmt); $s.Speak($it.text); $s.SetOutputToNull()
}`;
  execFileSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'inherit' });
}
// Произношение для синтезатора: латиница и аббревиатуры по-русски.
const SPEAK = [[/«No Name»/g, '«Ноу нэйм»'], [/No Name/g, 'Ноу нэйм'], [/ИИ/g, 'И-И'], [/QR-код/g, 'кью-ар код'], [/QR/g, 'кью-ар'], [/PIN/g, 'пин'],
  [/PDF/g, 'пэ-дэ-эф'], [/GitHub/g, 'гитхаб'], [/Ollama/g, 'Оллама'], [/Python/g, 'Пайтон'], [/Windows/g, 'Виндоус'], [/Linux/g, 'Линукс'], [/macOS/g, 'мак-о-эс'],
  [/Raspberry Pi/g, 'Распберри Пай'], [/nmcli/g, 'эн-эм-си-эл-ай'], [/install and run точка sh/g, 'инстол энд ран точка эс-аш'], [/MVP/g, 'эм-ви-пи'],
  [/Claude Code/g, 'Клод Код'], [/Word/g, 'Ворд'], [/«Что будет, если…»/g, '«Что будет, если»'], [/«No Name»/g, 'Ноу нэйм']];
const spoken = (t) => SPEAK.reduce((s, [a, b]) => s.replace(a, b), t);

try {
  log('кадры:', SCENES.length);
  const manifest = { chapters: CHAPTERS, scenes: [] };
  for (const s of reuse ? [] : SCENES) {
    const png = await captureScene(s);
    log('  ✓', s.id);
    manifest.scenes.push({ id: s.id, chapter: s.chapter, title: s.title || '', say: s.say, kind: s.shot.kind, phone: s.shot.kind === 'phone', install: s.chapter === 'install',
      png: '/' + png.slice(ROOT.length + 1).replace(/\\/g, '/'), wav: `/docs/video/build/${s.id}.wav` });
  }
  if (reuse) {
    // кадры прежние, текст и порядок — из scenes.mjs (его можно было поправить)
    const old = Object.fromEntries(JSON.parse(readFileSync(join(BUILD, 'manifest.json'), 'utf8')).scenes.map((x) => [x.id, x]));
    manifest.scenes = SCENES.map((s) => ({ ...old[s.id], say: s.say, title: s.title || '', wav: `/docs/video/build/${s.id}.wav` }));
  }
  if (!onlyFrames) {
    log('озвучка…');
    if (!reuse) tts(SCENES.map((s) => ({ file: join(BUILD, `${s.id}.wav`), text: spoken(s.say) })));
    if (VOICE) {
      // Живой голос: «07.mp3», «07_install-checks.m4a», «install-checks.wav» — по номеру или id сцены.
      const files = existsSync(VOICE) ? readdirSync(VOICE).filter((f) => MIME[extname(f).toLowerCase()]?.startsWith('audio/')) : [];
      mkdirSync(join(BUILD, 'voice'), { recursive: true });
      const missing = [];
      manifest.scenes.forEach((s, i) => {
        const n = i + 1;
        const f = files.find((x) => { const b = x.slice(0, -extname(x).length).toLowerCase(); return b === s.id || Number(b.match(/^d+/)?.[0]) === n; });
        if (!f) { missing.push(`${n} ${s.id}`); s.wav = `/docs/video/build/${s.id}.wav`; return; }
        const ext = extname(f).toLowerCase();
        copyFileSync(join(VOICE, f), join(BUILD, 'voice', s.id + ext));
        s.wav = `/docs/video/build/voice/${s.id}${ext}`;
      });
      log(`живой голос: ${SCENES.length - missing.length} из ${SCENES.length} сцен` + (missing.length ? `; синтезированный голос в: ${missing.join(', ')}` : ''));
    }
    writeFileSync(join(BUILD, 'manifest.json'), JSON.stringify(manifest));
    // Длительность каждой реплики считает браузер (после обрезки тишины) — так же, как при записи.
    await page('Emulation.clearDeviceMetricsOverride');
    await go(`http://127.0.0.1:${STATIC}/scripts/video/recorder.html?m=/docs/video/build/manifest.json&probe=1`, 500);
    let durs = null;
    for (let k = 0; k < 120 && !durs; k++) {
      const title = await evalJS('return document.title');
      if (/^error/.test(title || '')) throw new Error(title);
      if (/^durs /.test(title || '')) durs = JSON.parse(title.slice(5));
      else await sleep(500);
    }
    // Тайминги и субтитры (SRT).
    let t = 0.6; let srt = ''; let n = 1; const rows = [];
    const fmt = (x) => { const ms = Math.round(x * 1000); const h = Math.floor(ms / 3600000); const m = Math.floor(ms / 60000) % 60; const sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
    for (const s of manifest.scenes) {
      const d = durs[n - 1]; rows.push({ id: s.id, start: t, dur: d + 0.9 });
      srt += `${n++}\n${fmt(t)} --> ${fmt(t + d)}\n${s.say}\n\n`; t += d + 0.9;
    }
    writeFileSync(join(OUT, 'Znanie_v_korobke_video.srt'), srt, 'utf8');
    writeFileSync(join(BUILD, 'timings.json'), JSON.stringify({ total: t + 0.8, rows }, null, 1));
    log(`запись ролика ≈ ${Math.round(t)} с (идёт в реальном времени)…`);
    await go(`http://127.0.0.1:${STATIC}/scripts/video/recorder.html?m=/docs/video/build/manifest.json`, 1000);
    for (;;) {
      await sleep(5000);
      const title = await evalJS('return document.title');
      if (/^done|^error/.test(title || '')) { log(title); break; }
      if (/rec \d+0\//.test(title || '')) process.stdout.write(`\r[видео] ${title}   `);
    }
    if (uploaded?.endsWith('.mp4')) {
      // MediaRecorder пишет фрагментированный MP4 без общей длительности — пересобираем в обычный (перемотка, PowerPoint).
      const res = defragment(readFileSync(uploaded));
      if (res) writeFileSync(uploaded, res.file);
    }
    if (uploaded) log('готово:', uploaded, `${(statSync(uploaded).size / 1e6).toFixed(1)} МБ`);
  }
} finally {
  browser.kill(); py.kill(); statics.close();
  await sleep(500);
  try { rmSync(data, { recursive: true, force: true }); rmSync(profile, { recursive: true, force: true }); } catch { /* браузер ещё держит файлы */ }
}
process.exit(0);
