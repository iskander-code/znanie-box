// Фрагментированный MP4 (так пишет MediaRecorder в браузере) → обычный MP4 с полным индексом кадров.
// Без этого у ролика неверная длительность и не работает перемотка. Без ffmpeg и библиотек.
//   node scripts/video/defrag-mp4.mjs вход.mp4 выход.mp4
import { readFileSync, writeFileSync } from 'node:fs';

function boxes(buf, start = 0, end = buf.length) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let head = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); head = 16; } else if (size === 0) size = end - p;
    out.push({ type, start: p, size, data: p + head, end: p + size });
    p += size;
  }
  return out;
}
const child = (buf, box, type) => boxes(buf, box.data, box.end).find((b) => b.type === type);
const path = (buf, box, ...types) => types.reduce((b, t) => (b ? child(buf, b, t) : null), box);

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(body.length + 8, 0);
  h.write(type, 4, 'latin1');
  return Buffer.concat([h, body]);
}
const full = (type, version, flags, ...parts) => { const vf = Buffer.alloc(4); vf.writeUInt32BE((version << 24) | flags, 0); return box(type, vf, ...parts); };
const u32 = (...xs) => { const b = Buffer.alloc(4 * xs.length); xs.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const i32 = (...xs) => { const b = Buffer.alloc(4 * xs.length); xs.forEach((x, i) => b.writeInt32BE(x, i * 4)); return b; };

/** Копия box с новой длительностью (mvhd / tkhd / mdhd, версии 0 и 1). */
function withDuration(buf, b, duration) {
  const out = Buffer.from(buf.subarray(b.start, b.end));
  const v = out[b.data - b.start];
  const at = (b.data - b.start) + 4 + (v === 1 ? 16 : 8) + (b.type === 'tkhd' ? (v === 1 ? 8 : 8) : 4);
  // mvhd/mdhd: создание, изменение, timescale, duration; tkhd: создание, изменение, track_ID, reserved, duration
  if (v === 1) out.writeBigUInt64BE(BigInt(Math.round(duration)), at); else out.writeUInt32BE(Math.round(duration) >>> 0, at);
  return out;
}

export function defragment(buf) {
  const top = boxes(buf);
  const ftyp = top.find((b) => b.type === 'ftyp');
  const moov = top.find((b) => b.type === 'moov');
  if (!moov || !top.some((b) => b.type === 'moof')) return null; // уже обычный MP4
  const mvhd = child(buf, moov, 'mvhd');
  const movieScale = buf.readUInt32BE(mvhd.data + 4 + (buf[mvhd.data] === 1 ? 16 : 8));
  const trex = {};
  const mvex = child(buf, moov, 'mvex');
  for (const t of mvex ? boxes(buf, mvex.data, mvex.end).filter((b) => b.type === 'trex') : []) {
    const d = t.data + 4;
    trex[buf.readUInt32BE(d)] = { dur: buf.readUInt32BE(d + 8), size: buf.readUInt32BE(d + 12), flags: buf.readUInt32BE(d + 16) };
  }
  const traks = boxes(buf, moov.data, moov.end).filter((b) => b.type === 'trak').map((trak) => {
    const tkhd = child(buf, trak, 'tkhd');
    const id = buf.readUInt32BE(tkhd.data + 4 + (buf[tkhd.data] === 1 ? 16 : 8));
    const mdhd = path(buf, trak, 'mdia', 'mdhd');
    const scale = buf.readUInt32BE(mdhd.data + 4 + (buf[mdhd.data] === 1 ? 16 : 8));
    return { trak, tkhd, mdhd, id, scale, samples: [] };
  });
  const byId = Object.fromEntries(traks.map((t) => [t.id, t]));

  for (const moof of top.filter((b) => b.type === 'moof')) {
    for (const traf of boxes(buf, moof.data, moof.end).filter((b) => b.type === 'traf')) {
      const tfhd = child(buf, traf, 'tfhd');
      const tf = buf.readUInt32BE(tfhd.data) & 0xffffff;
      let p = tfhd.data + 4;
      const id = buf.readUInt32BE(p); p += 4;
      const tr = byId[id];
      const def = { ...(trex[id] || { dur: 0, size: 0, flags: 0 }) };
      let base = moof.start;
      if (tf & 0x1) { base = Number(buf.readBigUInt64BE(p)); p += 8; }
      if (tf & 0x2) p += 4;
      if (tf & 0x8) { def.dur = buf.readUInt32BE(p); p += 4; }
      if (tf & 0x10) { def.size = buf.readUInt32BE(p); p += 4; }
      if (tf & 0x20) { def.flags = buf.readUInt32BE(p); p += 4; }
      for (const trun of boxes(buf, traf.data, traf.end).filter((b) => b.type === 'trun')) {
        const vf = buf.readUInt32BE(trun.data);
        const ver = vf >>> 24;
        const fl = vf & 0xffffff;
        let q = trun.data + 4;
        const count = buf.readUInt32BE(q); q += 4;
        let off = base;
        if (fl & 0x1) { off = base + buf.readInt32BE(q); q += 4; }
        let first = null;
        if (fl & 0x4) { first = buf.readUInt32BE(q); q += 4; }
        for (let i = 0; i < count; i++) {
          const s = { dur: def.dur, size: def.size, flags: i === 0 && first !== null ? first : def.flags, cto: 0 };
          if (fl & 0x100) { s.dur = buf.readUInt32BE(q); q += 4; }
          if (fl & 0x200) { s.size = buf.readUInt32BE(q); q += 4; }
          if (fl & 0x400) { s.flags = buf.readUInt32BE(q); q += 4; }
          if (fl & 0x800) { s.cto = ver === 0 ? buf.readUInt32BE(q) : buf.readInt32BE(q); q += 4; }
          s.offset = off; off += s.size;
          tr.samples.push(s);
        }
      }
    }
  }

  // Новый mdat: данные кадров подряд, порядок как в исходном файле (дорожки уже чередуются по времени).
  const all = traks.flatMap((t) => t.samples.map((s) => ({ t, s }))).sort((a, b) => a.s.offset - b.s.offset);
  const mdatBody = Buffer.concat(all.map(({ s }) => buf.subarray(s.offset, s.offset + s.size)));

  const build = (mdatStart) => {
    let pos = mdatStart + 8;
    for (const { s } of all) { s.newOffset = pos; pos += s.size; }
    const trakBoxes = traks.map((t) => {
      const dur = t.samples.reduce((a, s) => a + s.dur, 0);
      const stts = [];
      for (const s of t.samples) { const l = stts[stts.length - 1]; if (l && l[1] === s.dur) l[0]++; else stts.push([1, s.dur]); }
      const ctts = [];
      for (const s of t.samples) { const l = ctts[ctts.length - 1]; if (l && l[1] === s.cto) l[0]++; else ctts.push([1, s.cto]); }
      const hasCtts = t.samples.some((s) => s.cto !== 0);
      const sync = t.samples.map((s, i) => ((s.flags & 0x10000) ? 0 : i + 1)).filter(Boolean);
      const stbl = boxes(buf, path(buf, t.trak, 'mdia', 'minf', 'stbl').data, path(buf, t.trak, 'mdia', 'minf', 'stbl').end);
      const stsd = stbl.find((b) => b.type === 'stsd');
      const parts = [buf.subarray(stsd.start, stsd.end),
        full('stts', 0, 0, u32(stts.length), ...stts.map(([n, d]) => u32(n, d))),
        ...(hasCtts ? [full('ctts', 1, 0, u32(ctts.length), ...ctts.map(([n, o]) => Buffer.concat([u32(n), i32(o)])))] : []),
        ...(sync.length && sync.length < t.samples.length ? [full('stss', 0, 0, u32(sync.length, ...sync))] : []),
        full('stsc', 0, 0, u32(1, 1, 1, 1)),
        full('stsz', 0, 0, u32(0, t.samples.length, ...t.samples.map((s) => s.size))),
        full('stco', 0, 0, u32(t.samples.length, ...t.samples.map((s) => s.newOffset)))];
      const minf = path(buf, t.trak, 'mdia', 'minf');
      const minfKids = boxes(buf, minf.data, minf.end).filter((b) => b.type !== 'stbl').map((b) => buf.subarray(b.start, b.end));
      const mdia = child(buf, t.trak, 'mdia');
      const mdiaKids = boxes(buf, mdia.data, mdia.end).map((b) => (b.type === 'mdhd' ? withDuration(buf, b, dur) : b.type === 'minf' ? box('minf', ...minfKids, box('stbl', ...parts)) : buf.subarray(b.start, b.end)));
      const trakKids = boxes(buf, t.trak.data, t.trak.end).filter((b) => b.type !== 'edts').map((b) => (b.type === 'tkhd' ? withDuration(buf, b, dur / t.scale * movieScale) : b.type === 'mdia' ? box('mdia', ...mdiaKids) : buf.subarray(b.start, b.end)));
      t.movieDur = dur / t.scale * movieScale;
      return box('trak', ...trakKids);
    });
    const movieDur = Math.max(...traks.map((t) => t.movieDur));
    const moovKids = boxes(buf, moov.data, moov.end).filter((b) => b.type !== 'mvex' && b.type !== 'trak').map((b) => (b.type === 'mvhd' ? withDuration(buf, b, movieDur) : buf.subarray(b.start, b.end)));
    return box('moov', ...moovKids, ...trakBoxes);
  };
  const ft = box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomiso2avc1mp41'));
  // moov перед mdat (удобно для показа с флешки и в браузере): размер moov не зависит от смещений — считаем дважды.
  let moovBuf = build(ft.length + 1e9);
  moovBuf = build(ft.length + moovBuf.length);
  const mh = Buffer.alloc(8); mh.writeUInt32BE(mdatBody.length + 8, 0); mh.write('mdat', 4, 'latin1');
  void ftyp;
  return { file: Buffer.concat([ft, moovBuf, mh, mdatBody]), seconds: Math.max(...traks.map((t) => t.samples.reduce((a, s) => a + s.dur, 0) / t.scale)) };
}

if (process.argv[1] && process.argv[1].endsWith('defrag-mp4.mjs')) {
  const [, , inp, out] = process.argv;
  const res = defragment(readFileSync(inp));
  if (!res) { console.log('Файл уже обычный MP4'); process.exit(0); }
  writeFileSync(out || inp, res.file);
  console.log(`Готово: ${(res.seconds / 60).toFixed(1)} мин, ${(res.file.length / 1e6).toFixed(1)} МБ`);
}
