// ===== Tata letak lembar jawaban (satuan mm, kertas A4) =====
const PAGE = { w: 210, h: 297 };
const MARKERS = [[12, 12], [198, 12], [198, 285], [12, 285]]; // TL, TR, BR, BL (pusat)
const MK_SIZE = 8;
const ORI = [24, 12]; // penanda arah (kotak kecil di sebelah kanan penanda kiri-atas)
const ORI_SIZE = 4.5;
const BR = 2.3;       // jari-jari bulatan
const PITCH = 6.2;    // jarak antar pilihan
const ROWH = 6.0;     // jarak antar baris soal
const GRID_Y = 66;
const ESSAY_BOTTOM = 279;
const LETTERS = 'ABCDE';

function buildItems(ex) {
  const items = [];
  let q = 1;
  for (let i = 0; i < ex.nPG; i++) items.push({ q: q++, type: 'pg', n: ex.opts });
  for (let i = 0; i < ex.nPGK; i++) items.push({ q: q++, type: 'pgk', n: ex.opts });
  for (let i = 0; i < ex.nBS; i++) items.push({ q: q++, type: 'bs', n: 2 });
  return items;
}

function computeLayout(ex) {
  const items = buildItems(ex);
  const cols = 4;
  const rows = Math.max(1, Math.ceil(items.length / cols));
  items.forEach((it, i) => {
    const c = Math.floor(i / rows), r = i % rows;
    const x0 = 20 + c * 43.5;
    it.nx = x0 + 7;
    it.y = GRID_Y + r * ROWH;
    it.col = c;
    it.opts = [];
    for (let k = 0; k < it.n; k++) {
      it.opts.push({ x: x0 + 11.5 + k * PITCH, y: it.y, label: it.type === 'bs' ? 'BS'[k] : LETTERS[k] });
    }
  });
  const gridBottom = GRID_Y + rows * ROWH - ROWH / 2;
  const absen = [];
  for (let row = 0; row < 2; row++) {
    const y = 41 + row * 7;
    const opts = [];
    for (let d = 0; d < 10; d++) opts.push({ x: 137 + d * 5.6, y, label: String(d) });
    absen.push({ y, opts });
  }
  const essays = [];
  const nE = (ex.essayMax || []).length;
  let essayTitleY = null, essayTooSmall = false;
  if (nE > 0) {
    essayTitleY = gridBottom + 6;
    const top = essayTitleY + 2.5, gap = 2;
    const h = (ESSAY_BOTTOM - top - gap * (nE - 1)) / nE;
    if (h < 16) essayTooSmall = true;
    for (let i = 0; i < nE; i++) essays.push({ n: i + 1, x: 20, y: top + i * (h + gap), w: 170, h });
  }
  return {
    items, rows, absen, essays, essayTitleY, essayTooSmall, gridBottom,
    nameBox: { x: 18, y: 33, w: 98, h: 18 },
  };
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function sheetSVG(ex) {
  const L = computeLayout(ex);
  const o = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="210mm" height="297mm" font-family="Arial, Helvetica, sans-serif">`);
  o.push(`<rect width="210" height="297" fill="#fff"/>`);
  for (const [x, y] of MARKERS) o.push(`<rect x="${x - MK_SIZE / 2}" y="${y - MK_SIZE / 2}" width="${MK_SIZE}" height="${MK_SIZE}" fill="#000"/>`);
  o.push(`<rect x="${ORI[0] - ORI_SIZE / 2}" y="${ORI[1] - ORI_SIZE / 2}" width="${ORI_SIZE}" height="${ORI_SIZE}" fill="#000"/>`);
  // judul
  o.push(`<text x="105" y="21" font-size="4.6" font-weight="bold" text-anchor="middle">${esc(ex.title || 'LEMBAR JAWABAN')}</text>`);
  const sub = [ex.mapel, ex.kelas].filter(Boolean).join('  ·  ');
  if (sub) o.push(`<text x="105" y="27" font-size="3.4" text-anchor="middle">${esc(sub)}</text>`);
  // identitas
  o.push(`<text x="20" y="40" font-size="3.4">Nama</text><text x="33" y="40" font-size="3.4">:</text><line x1="36" y1="40.6" x2="114" y2="40.6" stroke="#000" stroke-width="0.2" stroke-dasharray="0.6 0.6"/>`);
  o.push(`<text x="20" y="48" font-size="3.4">Kelas</text><text x="33" y="48" font-size="3.4">:</text><line x1="36" y1="48.6" x2="114" y2="48.6" stroke="#000" stroke-width="0.2" stroke-dasharray="0.6 0.6"/>`);
  o.push(`<text x="137" y="35.5" font-size="3" font-weight="bold">NO. ABSEN (hitamkan 2 angka)</text>`);
  o.push(`<text x="132.5" y="42" font-size="2.4" text-anchor="end">Puluhan</text><text x="132.5" y="49" font-size="2.4" text-anchor="end">Satuan</text>`);
  for (const row of L.absen) for (const b of row.opts) o.push(bubble(b, 'circle'));
  // instruksi
  o.push(`<line x1="18" y1="54" x2="192" y2="54" stroke="#000" stroke-width="0.3"/>`);
  o.push(`<text x="20" y="58.5" font-size="2.7">Hitamkan penuh atau beri tanda X tegas pada jawaban. Jangan mencoret di sekitar kotak hitam di pojok.</text>`);
  const legend = [];
  if (ex.nPG) legend.push('○ Pilihan ganda: pilih SATU');
  if (ex.nPGK) legend.push('□ PG kompleks: boleh LEBIH DARI SATU');
  if (ex.nBS) legend.push('B/S: Benar atau Salah');
  o.push(`<text x="20" y="62.3" font-size="2.7" font-weight="bold">${esc(legend.join('   |   '))}</text>`);
  // soal
  for (const it of L.items) {
    o.push(`<text x="${it.nx}" y="${it.y + 1.1}" font-size="3.1" font-weight="bold" text-anchor="end">${it.q}</text>`);
    for (const b of it.opts) o.push(bubble(b, it.type === 'pgk' ? 'square' : 'circle'));
  }
  // uraian
  if (L.essays.length) {
    o.push(`<text x="20" y="${L.essayTitleY}" font-size="3.2" font-weight="bold">URAIAN (tulis jawaban di dalam kotak)</text>`);
    for (const e of L.essays) {
      o.push(`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="none" stroke="#444" stroke-width="0.3" rx="1"/>`);
      o.push(`<text x="${e.x + 1.5}" y="${e.y + 3.6}" font-size="2.8" font-weight="bold" fill="#444">${e.n}.</text>`);
    }
  }
  o.push(`<text x="105" y="291" font-size="2.2" fill="#666" text-anchor="middle">Lembar ini dibaca otomatis oleh aplikasi. Jangan dilipat atau dicoret di luar tempat jawaban.</text>`);
  o.push('</svg>');
  return o.join('');
}

function bubble(b, shape) {
  const lab = `<text x="${b.x}" y="${b.y + 0.85}" font-size="2.4" fill="#c4c4c4" text-anchor="middle">${b.label}</text>`;
  if (shape === 'square') {
    const s = BR * 1.85;
    return `<rect x="${b.x - s / 2}" y="${b.y - s / 2}" width="${s}" height="${s}" rx="0.4" fill="none" stroke="#555" stroke-width="0.28"/>${lab}`;
  }
  return `<circle cx="${b.x}" cy="${b.y}" r="${BR}" fill="none" stroke="#555" stroke-width="0.28"/>${lab}`;
}
