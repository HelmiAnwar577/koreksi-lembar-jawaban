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
  const GRID_MIN = 0.05;
  let HRUN = 0.8, VRUN = 1.0, CEND = 16, CLAM = 0.02, LK = 0.8;
  if (window.__OPT && window.__OPT.lk) LK = window.__OPT.lk;
  if (window.__OPT && window.__OPT.cend) CEND = window.__OPT.cend;
  if (window.__OPT && window.__OPT.clam != null) CLAM = window.__OPT.clam;
  if (window.__RUN) [HRUN, VRUN] = window.__RUN; else [HRUN, VRUN] = [0.8, 1.0];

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

  // pojok blok: garis tepi atas/bawah/kiri/kanan dicocokkan (RANSAC) lalu dipotongkan.
  // Lebih tahan terhadap coretan yang menempel di tepi tabel dibanding titik ekstrem.
  function fitLine(pts, tol) {
    // garis berbentuk v = a*u + b (u = sumbu sepanjang tepi)
    if (pts.length < 10) return null;
    let best = null, bestN = -1;
    let seed = 12345;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let it = 0; it < 150; it++) {
      const p = pts[Math.floor(rnd() * pts.length)], q = pts[Math.floor(rnd() * pts.length)];
      if (Math.abs(q[0] - p[0]) < pts.length * 0.15) continue;
      const a = (q[1] - p[1]) / (q[0] - p[0]), b = p[1] - a * p[0];
      let n = 0;
      for (const r of pts) if (Math.abs(a * r[0] + b - r[1]) <= tol) n++;
      if (n > bestN) { bestN = n; best = [a, b]; }
    }
    if (!best) return null;
    // kuadrat terkecil pada inlier
    let su = 0, sv = 0, suu = 0, suv = 0, n = 0;
    for (const r of pts) if (Math.abs(best[0] * r[0] + best[1] - r[1]) <= tol) { su += r[0]; sv += r[1]; suu += r[0] * r[0]; suv += r[0] * r[1]; n++; }
    const den = n * suu - su * su;
    if (n < 5 || Math.abs(den) < 1e-9) return best;
    const a = (n * suv - su * sv) / den;
    return [a, (sv - a * su) / n];
  }
  function corners(comp, w) {
    const { x0, y0, x1, y1 } = comp;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const top = new Int32Array(bw).fill(1e9), bot = new Int32Array(bw).fill(-1);
    const left = new Int32Array(bh).fill(1e9), right = new Int32Array(bh).fill(-1);
    for (const i of comp.pix) {
      const x = i % w, y = (i - x) / w;
      const cx = x - x0, cy = y - y0;
      if (y < top[cx]) top[cx] = y; if (y > bot[cx]) bot[cx] = y;
      if (x < left[cy]) left[cy] = x; if (x > right[cy]) right[cy] = x;
    }
    const tol = Math.max(2, Math.min(bw, bh) * 0.012);
    const H = [], B = [], Lf = [], R = [];
    for (let cx = Math.floor(bw * 0.05); cx < bw * 0.95; cx++) { if (top[cx] < 1e9) H.push([x0 + cx, top[cx]]); if (bot[cx] >= 0) B.push([x0 + cx, bot[cx]]); }
    for (let cy = Math.floor(bh * 0.05); cy < bh * 0.95; cy++) { if (left[cy] < 1e9) Lf.push([y0 + cy, left[cy]]); if (right[cy] >= 0) R.push([y0 + cy, right[cy]]); }
    const lt = fitLine(H, tol), lb = fitLine(B, tol), ll = fitLine(Lf, tol), lr = fitLine(R, tol);
    if (!lt || !lb || !ll || !lr) return extremeCorners(comp, w);
    // titik potong: y = a*x + b (horizontal) dan x = c*y + d (vertikal)
    const cross = (hz, vt) => { const [a, b] = hz, [c, d] = vt; const y = (a * d + b) / (1 - a * c); return [c * y + d, y]; };
    return [cross(lt, ll), cross(lt, lr), cross(lb, lr), cross(lb, ll)];
  }
  function extremeCorners(comp, w) {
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

  // ---------- v2: tahan kertas melengkung ----------
  // gambar lurus dengan margin di sekeliling (supaya pojok yang meleset tetap tertangkap)
  function warpExt(g, w, h, quad, W, H, mx, my) {
    const Hm = homography([[0, 0], [W, 0], [W, H], [0, H]], quad);
    if (!Hm) return null;
    const We = W + 2 * mx, He = H + 2 * my;
    const out = new Float32Array(We * He);
    for (let v = 0; v < He; v++) for (let u = 0; u < We; u++) {
      const [x, y] = mapH(Hm, u - mx + 0.5, v - my + 0.5);
      const x0 = Math.floor(x - 0.5), y0 = Math.floor(y - 0.5);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { out[v * We + u] = 255; continue; }
      const fx = x - 0.5 - x0, fy = y - 0.5 - y0, i = y0 * w + x0;
      out[v * We + u] = (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
    }
    return { img: out, H: Hm, We, He };
  }
  // hanya garis panjang (garis tabel), huruf & tanda X yang miring hilang
  function runMask(bin, W, H, horiz, minRun) {
    const m = new Uint8Array(W * H);
    if (horiz) {
      for (let y = 0; y < H; y++) { let s = -1; for (let x = 0; x <= W; x++) { const on = x < W && bin[y * W + x]; if (on && s < 0) s = x; if (!on && s >= 0) { if (x - s >= minRun) for (let k = s; k < x; k++) m[y * W + k] = 1; s = -1; } } }
    } else {
      for (let x = 0; x < W; x++) { let s = -1; for (let y = 0; y <= H; y++) { const on = y < H && bin[y * W + x]; if (on && s < 0) s = y; if (!on && s >= 0) { if (y - s >= minRun) for (let k = s; k < y; k++) m[k * W + x] = 1; s = -1; } } }
    }
    return m;
  }
  // pilih n+1 garis (posisi naik) dengan jarak dalam [gMin,gMax], garis awal di [a0,a1], akhir di [b0,b1]
  function dpLines(proj, n, a0, a1, b0, b1, gMin, gMax, g0, lam) {
    const L = proj.length, NEG = -1e9;
    a0 = Math.max(0, a0); a1 = Math.min(L - 1, a1); b0 = Math.max(0, b0); b1 = Math.min(L - 1, b1);
    let prev = new Float64Array(L).fill(NEG);
    const back = [];
    for (let p = a0; p <= a1; p++) prev[p] = proj[p];
    for (let k = 1; k <= n; k++) {
      const cur = new Float64Array(L).fill(NEG), bk = new Int32Array(L).fill(-1);
      for (let p = 0; p < L; p++) {
        if (k === n && (p < b0 || p > b1)) continue;
        let best = NEG, bi = -1;
        for (let d = gMin; d <= gMax; d++) {
          const q = p - d; if (q < 0) break;
          if (prev[q] <= NEG / 2) continue;
          const v = prev[q] - lam * Math.abs(d - g0);
          if (v > best) { best = v; bi = q; }
        }
        if (bi >= 0) { cur[p] = best + proj[p]; bk[p] = bi; }
      }
      back.push(bk); prev = cur;
    }
    let end = -1, bv = NEG;
    for (let p = b0; p <= b1; p++) if (prev[p] > bv) { bv = prev[p]; end = p; }
    if (end < 0) return null;
    const lines = [end];
    for (let k = n - 1; k >= 0; k--) lines.unshift(back[k][lines[0]]);
    return { lines, score: bv / (n + 1) };
  }
  const smooth = (a) => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = (a[i - 1] || 0) * 0.25 + a[i] * 0.5 + (a[i + 1] || 0) * 0.25; return o; };

  function analyzeBlockV2(gray, w, h, comp, rowsGuess) {
    const a = analyzeBlockV2k(gray, w, h, comp, rowsGuess, LK);
    // garis tabel samar (foto buram): ulangi dengan binerisasi garis yang lebih peka
    if (a && a.lineScore >= 0.45) return a;
    const b = analyzeBlockV2k(gray, w, h, comp, rowsGuess, 0.9);
    return b || a;
  }
  function analyzeBlockV2k(gray, w, h, comp, rowsGuess, LK) {
    const quad = corners(comp, w);
    const topW = Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]);
    const leftH = Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]);
    if (topW < 40 || leftH < 40) return null;
    const rows = rowsGuess || (leftH / topW > 1.25 ? 20 : 10);
    const CW = 36, RH = 30;
    const W = CW * 6 + 8, H = RH * rows;
    const mx = 10, my = Math.round(RH * 0.9);
    const wp = warpExt(gray, w, h, quad, W, H, mx, my);
    if (!wp) return null;
    const { img: im, We, He } = wp;
    const bin = binarize(im, We, He, 14, 0.8);
    const lbin = LK === 0.8 ? bin : binarize(im, We, He, 14, LK); // lebih peka untuk garis tipis/buram
    const hm = runMask(lbin, We, He, true, Math.round(CW * HRUN));
    const vm = runMask(lbin, We, He, false, Math.round(RH * VRUN));
    // kolom: per pita horizontal (4 pita), garis paling kanan dekat tepi kanan tabel
    const NB = rows >= 20 ? 4 : 2;
    const bands = [];
    for (let bi = 0; bi < NB; bi++) {
      const ya = my + Math.round((H * bi) / NB), yb = my + Math.round((H * (bi + 1)) / NB);
      const vp = new Float32Array(We);
      for (let x = 0; x < We; x++) { let s = 0; for (let y = ya; y < yb; y++) s += vm[y * We + x]; vp[x] = s / (yb - ya); }
      const r = dpLines(smooth(vp), 5, 0, We - 1, mx + W - CEND, mx + W + 9, 24, 50, CW, CLAM);
      if (!r) return null;
      bands.push({ yc: (ya + yb) / 2, xs: r.lines, score: r.score });
    }
    const colAt = (y, k) => {
      if (y <= bands[0].yc) return bands[0].xs[k];
      for (let i = 0; i < NB - 1; i++) if (y <= bands[i + 1].yc) { const t = (y - bands[i].yc) / (bands[i + 1].yc - bands[i].yc); return bands[i].xs[k] * (1 - t) + bands[i + 1].xs[k] * t; }
      return bands[NB - 1].xs[k];
    };
    // baris: per kolom huruf, cari n+1 garis horizontal
    const strips = [];
    for (let k = 0; k < 5; k++) {
      const hp = new Float32Array(He);
      for (let y = 0; y < He; y++) {
        const xa = Math.round(colAt(y, k)) + 3, xb = Math.round(colAt(y, k + 1)) - 3;
        let s = 0; for (let x = xa; x < xb; x++) s += hm[y * We + x];
        hp[y] = xb > xa ? s / (xb - xa) : 0;
      }
      const r = dpLines(smooth(hp), rows, my - RH * 0.8, my + RH * 0.7, my + H - RH * 0.8, my + H + RH * 0.8, Math.round(RH * 0.6), Math.round(RH * 1.45), RH, 0.004);
      if (!r) return null;
      strips.push(r);
    }
    if (window.__OMR_DEBUG) console.log("lineScore", LK, strips.map((s) => s.score.toFixed(2)).join(","), bands.map((b) => b.score.toFixed(2)).join(","));
    // seberapa "tabel": garis harus jauh lebih gelap dari tengah kotak
    let on = 0, off = 0, cnt = 0;
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let k = 0; k < 5; k++) {
        const ya = strips[k].lines[r], yb = strips[k].lines[r + 1], yc = (ya + yb) / 2;
        const xa = colAt(yc, k), xb = colAt(yc, k + 1);
        const cw = xb - xa, rh = yb - ya;
        const sx0 = Math.round(xa + cw * 0.16), sx1 = Math.round(xb - cw * 0.16);
        const sy0 = Math.round(ya + rh * 0.16), sy1 = Math.round(yb - rh * 0.16);
        let ink = 0, n = 0;
        for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) { n++; ink += bin[y * We + x]; }
        // kontras garis (atas kotak) vs tengah kotak, pada gambar biner
        let lo = 0, mid = 0, m = 0;
        for (let x = Math.round(xa + 3); x < xb - 3; x++) { lo += bin[ya * We + x]; mid += bin[Math.round(yc) * We + x]; m++; }
        if (m) { on += lo / m; off += mid / m; cnt++; }
        row.push({ ink: n ? ink / n : 0, box: [xa - mx, ya - my, xb - mx, yb - my] });
      }
      cells.push(row);
    }
    const gridScore = cnt ? (on - off) / cnt : 0;
    if (window.__OMR_DEBUG) {
      const c = document.createElement("canvas"); c.width = We; c.height = He;
      const id = c.getContext("2d").createImageData(We, He);
      for (let i = 0; i < We * He; i++) { const v = bin[i] ? 0 : 255; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
      const dot = (x, y, r, g, b) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= We || y >= He) return; const j = (y * We + x) * 4; id.data[j] = r; id.data[j + 1] = g; id.data[j + 2] = b; };
      for (let k = 0; k < 5; k++) for (const y of strips[k].lines) for (let x = colAt(y, k); x < colAt(y, k + 1); x++) dot(x, y, 255, 0, 0);
      for (let y = my; y < my + H; y++) for (let k = 0; k <= 5; k++) dot(colAt(y, k), y, 0, 0, 255);
      c.getContext("2d").putImageData(id, 0, 0);
      (window.__WARPS = window.__WARPS || []).push(c.toDataURL());
    }
    return { quad, rows, W, H, Hm: wp.H, cells, gridScore, comp, v2: true, lineScore: strips.reduce((t, s) => t + s.score, 0) / strips.length };
  }

  function analyzeBlockV1(gray, w, h, comp, rowsGuess) {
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
    const hl = fitLines(hp, H, rows); if (window.__OMR_DEBUG) console.log("hl", JSON.stringify(hl));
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
    if (window.__OMR_DEBUG) {
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      const id = c.getContext("2d").createImageData(W, H);
      for (let i = 0; i < W * H; i++) { const v = bin[i] ? 0 : 255; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
      for (const y of hl) for (let x = 0; x < W; x++) { const j = (y * W + x) * 4; id.data[j] = 255; id.data[j + 1] = 0; id.data[j + 2] = 0; }
      for (const x of vl5) for (let y = 0; y < H; y++) { const j = (y * W + x) * 4; id.data[j] = 0; id.data[j + 1] = 0; id.data[j + 2] = 255; }
      c.getContext("2d").putImageData(id, 0, 0);
      (window.__WARPS = window.__WARPS || []).push(c.toDataURL());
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
    const need = total <= 20 ? 1 : total <= 40 ? 2 : 3;
    const findBlocks = (kb) => {
    const bin = binarize(gray, w, h, Math.round(Math.max(w, h) / 60), kb);
    const comps = bigComponents(bin, w, h, w * 0.14, h * 0.07)
      .filter((c) => {
        const bw = c.x1 - c.x0, bh = c.y1 - c.y0;
        const fill = c.n / (bw * bh);
        return fill > 0.03 && fill < 0.6 && bh / bw > 0.4 && bh / bw < 4.5;
      })
      .sort((a, b) => b.n - a.n)
      .slice(0, 8);
    let blocks = comps.map((c) => (opts.v1 ? analyzeBlockV1 : analyzeBlockV2)(gray, w, h, c, null));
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
    if (blocks.length === 0) return { error: "Tabel jawaban tidak ditemukan. Foto ulang dengan seluruh tabel terlihat jelas." };
    // pastikan blok yang dibutuhkan terbaca semua (1–20, 21–40, 41–50), supaya nomor tidak bergeser
    const big = blocks.filter((b) => b.rows === 20).length;
    if (big < Math.min(need, 2) || (need === 3 && blocks.length < 3) || (blocks[0].rows !== 20)) {
      return { error: `Baru ${blocks.length} dari ${need} kolom tabel yang terbaca.` };
    }
      return { blocks };
    };
    let blocks = null, firstErr = null;
    // foto buram/terang: ulangi dengan ambang yang lebih peka
    for (const kb of [0.82, 0.9, 0.95]) {
      const r = findBlocks(kb);
      if (r.blocks) { blocks = r.blocks; break; }
      firstErr = firstErr || r.error;
    }
    if (!blocks) return { success: false, error: firstErr };
    // penomoran: urut kiri ke kanan, tiap blok melanjutkan nomor blok sebelumnya
    let start = 1;
    blocks.forEach((b) => { b.start = start; start += b.rows; });

    // garis dasar tinta huruf cetak per kolom (persentil 30 di tiap blok)
    const rowsF = [];
    for (const b of blocks) {
      const base = [0, 1, 2, 3, 4].map((k) => {
        const v = b.cells.map((r) => r[k].ink).sort((x, y) => x - y);
        return v[Math.floor(v.length * 0.3)] || 0;
      });
      b.cells.forEach((row, r) => {
        const no = b.start + r;
        if (no > total) return;
        rowsF.push({ no, fills: row.map((c, k) => Math.max(0, c.ink - base[k])) });
      });
    }
    // tebal tanda X "biasa" di lembar ini (median dari baris yang jelas terisi)
    const maxes = rowsF.map((r) => Math.max(...r.fills)).filter((m) => m >= 0.08).sort((a, b) => a - b);
    const T = maxes.length >= 3 ? maxes[Math.floor(maxes.length / 2)] : 0.17;
    const answers = rowsF.map((r) => ({ no: r.no, ...decide(r.fills, multi.has(r.no), T), fills: r.fills.map((f) => +f.toFixed(3)) }));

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

  /**
   * T = tebal X biasa di lembar ini.
   * - kotak dengan tinta >= 0.5T dianggap disilang
   * - kotak dengan tinta jauh lebih tebal (>= 1.7T) dan ada X lain di baris itu = coretan ralat (dibatalkan)
   */
  function decide(fills, isMulti, T) {
    const ON = Math.max(0.05, 0.5 * T), WEAK = Math.max(0.035, 0.3 * T), HEAVY = 1.7 * T;
    const idx = [0, 1, 2, 3, 4].slice(0, fills.length);
    const on = idx.filter((k) => fills[k] >= ON);
    const weak = idx.filter((k) => fills[k] >= WEAK && fills[k] < ON);
    if (isMulti) {
      const heavy = on.filter((k) => fills[k] >= HEAVY);
      const keep = on.length > 1 ? on.filter((k) => !heavy.includes(k)) : on;
      return { sel: keep, doubt: weak.length > 0 || heavy.length > 0 };
    }
    if (on.length === 0) {
      if (!weak.length) return { sel: [], doubt: false };
      const k = weak.reduce((a, b) => (fills[b] > fills[a] ? b : a));
      return { sel: [k], doubt: true };
    }
    if (on.length === 1) {
      const k = on[0];
      const second = Math.max(0, ...idx.filter((j) => j !== k).map((j) => fills[j]));
      return { sel: [k], doubt: second >= Math.max(WEAK, 0.55 * fills[k]) };
    }
    // lebih dari satu kotak disilang: buang coretan ralat yang tebal
    const normal = on.filter((k) => fills[k] < HEAVY);
    if (normal.length === 1) return { sel: normal, doubt: false, ralat: true };
    const pool = normal.length ? normal : on;
    const k = pool.reduce((a, b) => (fills[b] > fills[a] ? b : a));
    return { sel: [k], doubt: true };
  }

  return { scan, LETTERS };
})();
