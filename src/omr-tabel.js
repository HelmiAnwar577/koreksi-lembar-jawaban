/**
 * omr-tabel.js — pembaca tabel PG (lembar jawab lama: tabel A–E, jawaban disilang X)
 * Berjalan 100% di HP, tanpa internet dan tanpa AI.
 *
 * Langkah:
 * 1. Binerisasi adaptif.
 * 2. Cari blok tabel = komponen garis gelap yang besar (semua garis tabel saling terhubung).
 * 3. Ambil 4 pojok tiap blok, luruskan (perspektif) ke persegi panjang.
 * 4. Cari garis baris & kolom di gambar yang sudah lurus, ukur tinta di tiap kotak.
 * 5. Kurangi "tinta huruf cetak" per kolom, putuskan jawaban; yang meragukan ditandai.
 */
window.KoreksiOMR = (function () {
  const LETTERS = ["A", "B", "C", "D", "E"];
  const GRID_MIN = 0.1;

  function toCanvas(img, maxSide) {
    const sc = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * sc);
    c.height = Math.round(img.height * sc);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  function grayOf(ctx, w, h) {
    const d = ctx.getImageData(0, 0, w, h).data;
    const g = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const j = i * 4;
      // pakai kanal paling gelap supaya tinta biru/hitam sama-sama terlihat
      g[i] = Math.min(0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2], d[j] * 0.9 + 25);
    }
    return g;
  }

  function integral(g, w, h) {
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += g[y * w + x];
        I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
      }
    }
    return I;
  }

  function binarize(g, w, h, r, k) {
    const I = integral(g, w, h);
    const W = w + 1;
    const bin = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const s = I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0];
        const m = s / ((x1 - x0) * (y1 - y0));
        if (g[y * w + x] < m * k) bin[y * w + x] = 1;
      }
    }
    return bin;
  }

  // komponen terhubung (8 arah) — kembalikan komponen besar beserta pikselnya
  function bigComponents(bin, w, h, minBoxW, minBoxH) {
    const lab = new Int32Array(w * h);
    const stack = new Int32Array(w * h);
    const out = [];
    let id = 0;
    for (let s = 0; s < w * h; s++) {
      if (!bin[s] || lab[s]) continue;
      id++;
      let sp = 0; stack[sp++] = s; lab[s] = id;
      let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
      const pix = [];
      while (sp) {
        const i = stack[--sp];
        const x = i % w, y = (i - x) / w;
        n++; pix.push(i);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (bin[j] && !lab[j]) { lab[j] = id; stack[sp++] = j; }
        }
      }
      if (x1 - x0 >= minBoxW && y1 - y0 >= minBoxH) out.push({ x0, y0, x1, y1, n, pix });
    }
    return out;
  }

  function homography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
      if (Math.abs(A[c][c]) < 1e-12) return null;
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    const H = b.map((v, i) => v / A[i][i]); H.push(1);
    return H;
  }
  const mapH = (H, x, y) => { const d = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d]; };

  function corners(comp, w) {
    let tl, tr, br, bl, a = Infinity, b = -Infinity, c = -Infinity, d = Infinity;
    for (const i of comp.pix) {
      const x = i % w, y = (i - x) / w;
      if (x + y < a) { a = x + y; tl = [x, y]; }
      if (x + y > b) { b = x + y; br = [x, y]; }
      if (x - y > c) { c = x - y; tr = [x, y]; }
      if (x - y < d) { d = x - y; bl = [x, y]; }
    }
    return [tl, tr, br, bl];
  }

  // luruskan satu blok ke ukuran W x H (sampling bilinear dari gambar abu-abu)
  function warp(g, w, h, quad, W, H) {
    const Hm = homography([[0, 0], [W, 0], [W, H], [0, H]], quad);
    if (!Hm) return null;
    const out = new Float32Array(W * H);
    for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
      const [x, y] = mapH(Hm, u + 0.5, v + 0.5);
      const x0 = Math.floor(x - 0.5), y0 = Math.floor(y - 0.5);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { out[v * W + u] = 255; continue; }
      const fx = x - 0.5 - x0, fy = y - 0.5 - y0, i = y0 * w + x0;
      out[v * W + u] = (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
    }
    return { img: out, H: Hm };
  }

  // cari n+1 garis berjarak rata pada proyeksi (fit sisir: offset & jarak), lalu geser tiap garis ke puncak terdekat
  function fitLines(proj, len, n) {
    const p = Array.from(proj);
    let best = { s: -1 };
    const step0 = len / n;
    for (let pitch = step0 * 0.9; pitch <= step0 * 1.06; pitch += step0 * 0.004) {
      for (let off = -step0 * 0.1; off <= len - pitch * n + step0 * 0.1; off += 0.5) {
        let s = 0;
        for (let k = 0; k <= n; k++) { const i = Math.round(off + k * pitch); if (i >= 0 && i < len) s += p[i]; }
        if (s > best.s) best = { s, off, pitch };
      }
    }
    const lines = [];
    const tol = Math.max(1, Math.round(best.pitch * 0.18));
    for (let k = 0; k <= n; k++) {
      const c = Math.round(best.off + k * best.pitch);
      let bi = c, bv = -1;
      for (let i = c - tol; i <= c + tol; i++) if (i >= 0 && i < len && p[i] > bv) { bv = p[i]; bi = i; }
      lines.push(bi);
    }
    return lines;
  }

  function analyzeBlock(gray, w, h, comp, rowsGuess) {
    const quad = corners(comp, w);
    const topW = Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]);
    const leftH = Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]);
    const rows = rowsGuess || (leftH / topW > 1.25 ? 20 : 10);
    const CW = 36, RH = 30; // piksel per kolom/baris di gambar lurus
    const W = CW * 6 + 8, H = RH * rows;
    if (topW < 40 || leftH < 40) return null;
    const wp = warp(gray, w, h, quad, W, H);
    if (!wp) return null;
    const im = wp.img;
    // binerisasi gambar lurus
    const bin = binarize(im, W, H, 14, 0.8);
    // proyeksi untuk garis horizontal dan vertikal
    const hp = new Float32Array(H), vp = new Float32Array(W);
    for (let y = 0; y < H; y++) { let s = 0; for (let x = 0; x < W; x++) s += bin[y * W + x]; hp[y] = s / W; }
    for (let x = 0; x < W; x++) { let s = 0; for (let y = 0; y < H; y++) s += bin[y * W + x]; vp[x] = s / H; }
    const hl = fitLines(hp, H, rows);
    // kolom: 1 kolom nomor (lebih lebar) + 5 kolom huruf. cari 5 kolom huruf dari kanan.
    const vl5 = fitLinesRight(vp, W);
    // seberapa "tabel" blok ini: garis harus jauh lebih gelap dari tengah kotak
    const contrast = (proj, lines) => {
      let on = 0, off = 0;
      for (let k = 0; k < lines.length; k++) on += proj[lines[k]];
      for (let k = 0; k < lines.length - 1; k++) off += proj[Math.round((lines[k] + lines[k + 1]) / 2)];
      return on / lines.length - off / (lines.length - 1);
    };
    const gridScore = Math.min(contrast(hp, hl), contrast(vp, vl5));
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const y0 = hl[r], y1 = hl[r + 1], rh = y1 - y0;
      const row = [];
      for (let k = 0; k < 5; k++) {
        const x0 = vl5[k], x1 = vl5[k + 1], cw = x1 - x0;
        const sx0 = Math.round(x0 + cw * 0.16), sx1 = Math.round(x1 - cw * 0.16);
        const sy0 = Math.round(y0 + rh * 0.16), sy1 = Math.round(y1 - rh * 0.16);
        let ink = 0, n = 0, dark = 0;
        for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) {
          n++; ink += bin[y * W + x];
          dark += Math.max(0, 1 - im[y * W + x] / 200);
        }
        row.push({ ink: n ? ink / n : 0, dark: n ? dark / n : 0, box: [x0, y0, x1, y1] });
      }
      cells.push(row);
    }
    return { quad, rows, W, H, Hm: wp.H, cells, hl, vl5, im, gridScore, comp };
  }

  function fitLinesRight(vp, W) {
    // 6 garis untuk 5 kolom huruf; kolom nomor di kiri lebih lebar
    let best = { s: -1 };
    for (let pitch = 28; pitch <= 40; pitch += 0.25) {
      for (let right = W - 12; right < W; right++) {
        let s = 0;
        for (let k = 0; k <= 5; k++) { const i = Math.round(right - (5 - k) * pitch); if (i >= 0) s += vp[i]; }
        if (s > best.s) best = { s, pitch, right };
      }
    }
    const lines = [];
    const tol = Math.round(best.pitch * 0.15);
    for (let k = 0; k <= 5; k++) {
      const c = Math.round(best.right - (5 - k) * best.pitch);
      let bi = c, bv = -1;
      for (let i = c - tol; i <= c + tol; i++) if (i >= 0 && i < W && vp[i] > bv) { bv = vp[i]; bi = i; }
      lines.push(bi);
    }
    return lines;
  }

  /**
   * scan(img, opts) -> { success, blocks, answers:[{no, sel:[idx], fills, doubt}], debugUrl, pageUrl, essayUrl, nameUrl }
   * opts.total  : jumlah soal yang dibaca dari tabel
   * opts.multi  : Set nomor soal yang boleh lebih dari satu jawaban (PG kompleks)
   */
  function scan(img, opts = {}) {
    const total = opts.total || 40;
    const multi = opts.multi || new Set();
    const cv = toCanvas(img, 1600);
    const w = cv.width, h = cv.height;
    const ctx = cv.getContext("2d");
    const gray = grayOf(ctx, w, h);
    const bin = binarize(gray, w, h, Math.round(Math.max(w, h) / 60), 0.82);
    const comps = bigComponents(bin, w, h, w * 0.14, h * 0.07)
      .filter((c) => {
        const bw = c.x1 - c.x0, bh = c.y1 - c.y0;
        const fill = c.n / (bw * bh);
        return fill > 0.03 && fill < 0.6 && bh / bw > 0.4 && bh / bw < 4.5;
      })
      .sort((a, b) => b.n - a.n)
      .slice(0, 8);
    let blocks = comps.map((c) => analyzeBlock(gray, w, h, c, null));
    if (window.__OMR_DEBUG) console.log("blocks", JSON.stringify(comps.map((c) => [c.x0, c.y0, c.x1, c.y1])), blocks.map((b) => b ? b.gridScore.toFixed(2) + "/" + b.rows : "x").join(","));
    blocks = blocks.filter((b) => b && b.gridScore > GRID_MIN);
    // blok tabel sejajar: ambil yang tingginya mirip dengan blok terbaik, maksimal 3, urut kiri ke kanan
    blocks.sort((a, b) => b.gridScore - a.gridScore);
    if (blocks.length) {
      const ref = blocks[0];
      const cellH = (b) => (b.comp.y1 - b.comp.y0) / b.rows;
      blocks = blocks.filter((b) => Math.abs(cellH(b) / cellH(ref) - 1) < 0.35 && Math.abs(b.comp.y0 - ref.comp.y0) < (ref.comp.y1 - ref.comp.y0) * 0.5);
    }
    blocks = blocks.slice(0, 3).sort((a, b) => a.comp.x0 - b.comp.x0);
    if (blocks.length === 0) return { success: false, error: "Tabel jawaban tidak ditemukan. Foto ulang dengan seluruh tabel terlihat jelas." };
    // pastikan blok yang dibutuhkan terbaca semua (1–20, 21–40, 41–50), supaya nomor tidak bergeser
    const need = total <= 20 ? 1 : total <= 40 ? 2 : 3;
    const big = blocks.filter((b) => b.rows === 20).length;
    if (big < Math.min(need, 2) || (need === 3 && blocks.length < 3) || (blocks[0].rows !== 20)) {
      return { success: false, error: `Baru ${blocks.length} dari ${need} kolom tabel yang terbaca.` };
    }
    // penomoran: urut kiri ke kanan, tiap blok melanjutkan nomor blok sebelumnya
    let start = 1;
    blocks.forEach((b) => { b.start = start; start += b.rows; });

    // garis dasar tinta huruf cetak per kolom (persentil 30 di tiap blok)
    const answers = [];
    for (const b of blocks) {
      const base = [0, 1, 2, 3, 4].map((k) => {
        const v = b.cells.map((r) => r[k].ink).sort((x, y) => x - y);
        return v[Math.floor(v.length * 0.3)] || 0;
      });
      b.cells.forEach((row, r) => {
        const no = b.start + r;
        if (no > total) return;
        const fills = row.map((c, k) => Math.max(0, c.ink - base[k]));
        answers.push({ no, ...decide(fills, multi.has(no)), fills: fills.map((f) => +f.toFixed(3)) });
      });
    }

    // gambar bukti (kotak hijau = terbaca dipilih, kuning = ragu)
    ctx.lineWidth = Math.max(2, w / 500);
    for (const b of blocks) {
      b.cells.forEach((row, r) => {
        const no = b.start + r;
        const a = answers.find((x) => x.no === no);
        if (!a) return;
        row.forEach((c, k) => {
          if (!a.sel.includes(k)) return;
          const [x0, y0, x1, y1] = c.box;
          const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([u, v]) => mapH(b.Hm, u, v));
          ctx.strokeStyle = a.doubt ? "#F59E0B" : "#16A34A";
          ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
        });
      });
    }
    const bx0 = Math.max(0, Math.min(...blocks.map((b) => Math.min(b.quad[0][0], b.quad[3][0]))) - 15);
    const bx1 = Math.min(w, Math.max(...blocks.map((b) => Math.max(b.quad[1][0], b.quad[2][0]))) + 15);
    const by0 = Math.max(0, Math.min(...blocks.map((b) => Math.min(b.quad[0][1], b.quad[1][1]))) - 15);
    const by1 = Math.min(h, Math.max(...blocks.map((b) => Math.max(b.quad[2][1], b.quad[3][1]))) + 15);
    const crop = (x0, y0, x1, y1, q = 0.8) => {
      x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(w, x1); y1 = Math.min(h, y1);
      if (x1 - x0 < 10 || y1 - y0 < 10) return null;
      const c = document.createElement("canvas");
      c.width = Math.round(x1 - x0); c.height = Math.round(y1 - y0);
      c.getContext("2d").drawImage(cv, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", q);
    };
    const tableH = by1 - by0;
    return {
      success: answers.length > 0,
      answers,
      blocks: blocks.length,
      debugUrl: crop(bx0, by0, bx1, by1, 0.85),
      // area di atas tabel (nama/kelas) dan di bawah tabel (essay)
      nameUrl: crop(bx0, Math.max(0, by0 - tableH * 0.45), bx1, by0, 0.7),
      essayUrl: crop(0, by1, w, h, 0.75),
    };
  }

  function decide(fills, isMulti) {
    const MARK = 0.12, LOW = 0.06;
    const sel = [], unsure = [];
    fills.forEach((f, k) => { if (f >= MARK) sel.push(k); else if (f >= LOW) unsure.push(k); });
    if (isMulti) return { sel, doubt: unsure.length > 0 };
    if (sel.length === 1 && !unsure.length) return { sel, doubt: false };
    if (!sel.length && !unsure.length) return { sel: [], doubt: false };
    const pool = sel.length ? sel : unsure;
    const k = pool.reduce((a, b) => (fills[b] > fills[a] ? b : a));
    return { sel: [k], doubt: true };
  }

  return { scan, LETTERS };
})();
