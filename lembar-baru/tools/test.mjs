import { chromium } from 'playwright';
import fs from 'fs';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); else if (m.text().startsWith('combo')) console.log(m.text()); });
await page.goto('file://' + process.cwd() + '/dist/index.html');
await page.waitForTimeout(500);
const out = await page.evaluate(async (cases) => {
  window.__DBG = 0; const ex = newExam(); ex.essayMax = [10,10,10,10,10];
  const L = computeLayout(ex);
  const svg = sheetSVG(ex);
  const img = new Image();
  await new Promise(r => { img.onload = r; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
  const PX = 8;
  const results = [];
  const shots = [];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const cs of cases) {
    // halaman terisi
    const pc = document.createElement('canvas'); pc.width = 210 * PX; pc.height = 297 * PX;
    const c = pc.getContext('2d'); c.drawImage(img, 0, 0, pc.width, pc.height);
    c.strokeStyle = cs.ink; c.fillStyle = cs.ink; c.lineCap = 'round';
    const truth = [];
    const mark = (b, style) => {
      const x = b.x * PX, y = b.y * PX, r = 2.2 * PX;
      const j = () => (rnd() - 0.5) * 0.6 * PX;
      if (style === 'x') { c.lineWidth = (cs.penW || 0.45) * PX; c.beginPath(); c.moveTo(x - r + j(), y - r + j()); c.lineTo(x + r + j(), y + r + j()); c.moveTo(x + r + j(), y - r + j()); c.lineTo(x - r + j(), y + r + j()); c.stroke(); }
      else { c.beginPath(); c.arc(x + j() * 0.3, y + j() * 0.3, r * 0.95, 0, 7); c.fill(); }
    };
    L.items.forEach((it, i) => {
      let sel;
      if (it.type === 'pgk') { sel = []; for (let k = 0; k < it.n; k++) if (rnd() < 0.4) sel.push(k); }
      else sel = rnd() < 0.05 ? [] : [Math.floor(rnd() * it.n)];
      sel.forEach(k => mark(it.opts[k], cs.style === 'mix' ? (rnd() < 0.5 ? 'x' : 'fill') : cs.style));
      if (cs.messy && it.type === 'pg' && rnd() < 0.15) { // coretan ralat / tanda tipis
        const k = (sel[0] ?? 0) === 0 ? 1 : 0;
        if (rnd() < 0.5) { c.save(); c.globalAlpha = 0.25; mark(it.opts[k], 'x'); c.restore(); truth.push({faint: sel}); } else { mark(it.opts[k], 'x'); truth.push(null); }
        return;
      }
      truth.push(sel);
    });
    const absen = 1 + Math.floor(rnd() * 36);
    mark(L.absen[0].opts[Math.floor(absen / 10)], 'fill'); mark(L.absen[1].opts[absen % 10], 'fill');
    c.font = `${4 * PX}px cursive`; c.fillText('Budi Santoso', 40 * PX, 39.5 * PX);
    L.essays.forEach(e => { c.font = `${5 * PX}px serif`; c.fillText('안녕하세요 반갑습니다', (e.x + 6) * PX, (e.y + 9) * PX); });
    // foto: latar meja, rotasi, skala, perspektif ringan, gradasi cahaya, noise
    const W = cs.W || 1600, H = cs.H || 2100;
    const ph = document.createElement('canvas'); ph.width = W; ph.height = H;
    const p = ph.getContext('2d');
    p.fillStyle = cs.bg; p.fillRect(0, 0, W, H);
    // tombol keyboard palsu sebagai pengganggu
    p.fillStyle = '#111'; for (let i = 0; i < 8; i++) p.fillRect(40 + i * 120, 20, 90, 70);
    if (cs.persp) {
      // perspektif nyata + lengkungan kertas
      const src = pc.getContext('2d').getImageData(0, 0, pc.width, pc.height).data;
      const dst = p.getImageData(0, 0, W, H);
      const cw = pc.width, ch = pc.height;
      const Q = cs.persp; // pojok kertas di foto
      const Hm = OMR.homography(Q, [[0,0],[cw,0],[cw,ch],[0,ch]]);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let [u, v] = OMR.applyH(Hm, x, y);
        u += Math.sin(v / ch * Math.PI) * (cs.curl || 0) * Math.sin(u / cw * Math.PI * 2);
        v += Math.sin(u / cw * Math.PI) * (cs.curl || 0);
        const ui = u | 0, vi = v | 0;
        if (ui < 0 || vi < 0 || ui >= cw || vi >= ch) continue;
        const si = (vi * cw + ui) * 4, di = (y * W + x) * 4;
        dst.data[di] = src[si]; dst.data[di+1] = src[si+1]; dst.data[di+2] = src[si+2];
      }
      p.putImageData(dst, 0, 0);
    } else {
    p.save(); p.translate(W / 2 + (cs.dx || 0), H / 2 + (cs.dy || 0)); p.rotate(cs.rot * Math.PI / 180); p.transform(1, cs.shear || 0, 0, 1, 0, 0);
    const sc = cs.scale * H / pc.height; p.scale(sc, sc);
    p.drawImage(pc, -pc.width / 2, -pc.height / 2); p.restore();
    }
    const gr = p.createLinearGradient(0, 0, W, H); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, `rgba(0,0,0,${cs.shade})`);
    p.fillStyle = gr; p.fillRect(0, 0, W, H);
    const id = p.getImageData(0, 0, W, H);
    for (let i = 0; i < id.data.length; i += 4) { const n = (rnd() - 0.5) * cs.noise; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n; }
    p.putImageData(id, 0, 0);
    const t0 = performance.now();
    window.__DBG = !!cs.messy; const r = OMR.processCanvas(ph, ex);
    const ms = Math.round(performance.now() - t0);
    if (r.error) { results.push({ name: cs.name, error: r.error, ms }); continue; }
    let wrong = 0, flagged = 0, wrongUnflagged = 0;
    r.items.forEach((x, i) => {
      if (truth[i] === null) { if (x.flag) flagged++; else wrongUnflagged++; return; }
      if (truth[i].faint) { 0&&console.log('combo faint', JSON.stringify(x.fills), x.flag, JSON.stringify(x.sel), JSON.stringify(truth[i].faint)); return; }
      const ok = JSON.stringify(x.sel) === JSON.stringify(truth[i]);
      if (!ok) wrong++; if (x.flag) flagged++; if (!ok && !x.flag) wrongUnflagged++;
    });
    results.push({ name: cs.name, ms, absen: r.absen, absenTruth: absen, wrong, flagged, wrongUnflagged, n: truth.length });
    if (shots.length < 2) shots.push({ photo: ph.toDataURL('image/jpeg', 0.8), page: r.page });
  }
  return { results, shots };
}, [
  { name: 'X biru, lurus', style: 'x', ink: '#1e3a8a', rot: 0, scale: 0.85, shade: 0.2, noise: 20, bg: '#6b4f3a' },
  { name: 'arsir pensil, miring 8°', style: 'fill', ink: '#555', rot: 8, scale: 0.8, shade: 0.35, noise: 30, bg: '#334155' },
  { name: 'campuran, miring -12°, geser', style: 'mix', ink: '#111', rot: -12, scale: 0.75, shade: 0.4, noise: 25, bg: '#5b5b5b', dx: 60, dy: 40, shear: 0.03 },
  { name: 'terbalik 180°', style: 'x', ink: '#1e3a8a', rot: 180, scale: 0.85, shade: 0.2, noise: 20, bg: '#3f3f46' },
  { name: 'landscape 90°', style: 'mix', ink: '#1e3a8a', rot: 90, scale: 0.6, shade: 0.2, noise: 20, bg: '#3f3f46', W: 2100, H: 1600 },
  { name: 'perspektif + lengkung', style: 'x', ink: '#1e3a8a', rot: 0, shade: 0.3, noise: 20, bg: '#3f3f46', persp: [[260,180],[1380,260],[1500,1950],[120,1880]], curl: 14 },
  { name: 'perspektif kuat + coretan ralat', style: 'mix', ink: '#1e3a8a', rot: 0, shade: 0.3, noise: 25, bg: '#57534e', persp: [[400,250],[1250,230],[1550,2000],[60,2020]], curl: 8, messy: true },
  { name: 'pulpen tipis 0.25mm', style: 'x', penW: 0.25, ink: '#1e3a8a', rot: 4, scale: 0.8, shade: 0.3, noise: 20, bg: '#3f3f46' },
  { name: 'kecil di frame', style: 'x', ink: '#1e40af', rot: 3, scale: 0.55, shade: 0.3, noise: 30, bg: '#6b7280' },
]);
out.results.forEach(r => console.log(JSON.stringify(r)));
console.log('errors', errs);
out.shots.forEach((s, i) => { fs.writeFileSync(`/tmp/photo${i}.jpg`, Buffer.from(s.photo.split(',')[1], 'base64')); fs.writeFileSync(`/tmp/page${i}.jpg`, Buffer.from(s.page.split(',')[1], 'base64')); });
await browser.close();
