// ===== Mesin pembaca lembar jawaban (berjalan di HP, tanpa internet) =====
const OMR = (() => {
  const S = 5;            // piksel per mm pada gambar hasil pelurusan
  const MARK = 0.17;      // >= ini dianggap diisi
  const LOW = 0.08;       // di antara LOW..MARK dianggap meragukan

  async function fileToCanvas(file, maxSide = 2200) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) {
      bmp = await new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img); img.onerror = rej;
        img.src = URL.createObjectURL(file);
      });
    }
    const w0 = bmp.width, h0 = bmp.height;
    const sc = Math.min(1, maxSide / Math.max(w0, h0));
    const w = Math.round(w0 * sc), h = Math.round(h0 * sc);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    return cv;
  }

  function toGray(rgba, n) {
    const g = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    return g;
  }

  function integral(g, w, h) {
    const W = w + 1, I = new Float64Array(W * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += g[y * w + x];
        I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row;
      }
    }
    return I;
  }
  function boxMean(I, w, h, x, y, r) {
    const W = w + 1;
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1);
    const s = I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0];
    return s / ((x1 - x0) * (y1 - y0));
  }

  // --- cari 4 kotak hitam di pojok ---
  function findCandidates(g, w, h) {
    const I = integral(g, w, h);
    const r = Math.round(Math.max(w, h) / 24);
    const n = w * h;
    const dark = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (g[i] < boxMean(I, w, h, x, y, r) * 0.62 && g[i] < 150) dark[i] = 1;
    }
    const minSide = Math.min(w, h);
    const minA = Math.pow(minSide * 0.006, 2), maxA = Math.pow(minSide * 0.09, 2);
    const stack = new Int32Array(n);
    const comps = [];
    for (let s = 0; s < n; s++) {
      if (dark[s] !== 1) continue;
      let sp = 0; stack[sp++] = s; dark[s] = 2;
      let area = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      while (sp) {
        const i = stack[--sp];
        const x = i % w, y = (i / w) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && dark[i - 1] === 1) { dark[i - 1] = 2; stack[sp++] = i - 1; }
        if (x < w - 1 && dark[i + 1] === 1) { dark[i + 1] = 2; stack[sp++] = i + 1; }
        if (y > 0 && dark[i - w] === 1) { dark[i - w] = 2; stack[sp++] = i - w; }
        if (y < h - 1 && dark[i + w] === 1) { dark[i + w] = 2; stack[sp++] = i + w; }
      }
      if (area < minA || area > maxA) continue;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      const asp = bw / bh;
      if (asp < 0.5 || asp > 2) continue;
      const fill = area / (bw * bh);
      if (fill < 0.55) continue;
      comps.push({ x: sx / area, y: sy / area, area, fill });
    }
    return comps;
  }

  function homography(src, dst) { // src[i]=[x,y] -> dst[i]=[u,v]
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
    const H = b.map((v, i) => v / A[i][i]);
    H.push(1);
    return H;
  }
  function applyH(H, x, y) {
    const d = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
  }

  function meanAround(g, w, h, H, mx, my, rad) {
    let s = 0, c = 0;
    for (let dy = -rad; dy <= rad; dy += rad / 2) for (let dx = -rad; dx <= rad; dx += rad / 2) {
      const [x, y] = applyH(H, mx + dx, my + dy);
      const xi = Math.round(x), yi = Math.round(y);
      if (xi < 0 || yi < 0 || xi >= w || yi >= h) return null;
      s += g[yi * w + xi]; c++;
    }
    return s / c;
  }

  function shoelace(p) {
    let a = 0;
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; a += p[i].x * p[j].y - p[j].x * p[i].y; }
    return a / 2;
  }

  function projArea(H, cx, cy, size) {
    const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const [x, y] = applyH(H, cx + a * size / 2, cy + b * size / 2); return { x, y }; });
    return Math.abs(shoelace(q));
  }
  // cek: ukuran 4 penanda sesuai, dan kotak penanda arah benar-benar ada di tempatnya
  function verify(H, pts, all) {
    for (let i = 0; i < 4; i++) {
      const [mx, my] = MARKERS[i];
      const [x, y] = applyH(H, mx, my);
      const p = pts.find(c => Math.hypot(c.x - x, c.y - y) < Math.max(3, Math.sqrt(projArea(H, mx, my, 1.2))));
      if (!p) return false;
      const r = p.area / projArea(H, mx, my, MK_SIZE);
      if (r < 0.5 || r > 1.6) return false;
    }
    const [ox, oy] = applyH(H, ORI[0], ORI[1]);
    const ea = projArea(H, ORI[0], ORI[1], ORI_SIZE);
    const tol = Math.sqrt(projArea(H, ORI[0], ORI[1], 1.5));
    return all.some(c => Math.hypot(c.x - ox, c.y - oy) < tol && c.area / ea > 0.45 && c.area / ea < 1.8);
  }

  function locatePage(g, w, h) {
    let cands = findCandidates(g, w, h);
    if (cands.length < 4) return { error: 'Kotak hitam di 4 pojok tidak ditemukan.' };
    const all = cands.slice();
    cands.sort((a, b) => b.area - a.area);
    cands = cands.slice(0, 18);
    const combos = [];
    const m = cands.length;
    for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) for (let c = b + 1; c < m; c++) for (let d = c + 1; d < m; d++) {
      const pts = [cands[a], cands[b], cands[c], cands[d]];
      const areas = pts.map(p => p.area);
      if (Math.min(...areas) / Math.max(...areas) < 0.15) continue;
      const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4, cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
      pts.sort((p, q) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx));
      let sign = 0, ok = true;
      for (let i = 0; i < 4; i++) {
        const p0 = pts[i], p1 = pts[(i + 1) % 4], p2 = pts[(i + 2) % 4];
        const cr = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
        const s = Math.sign(cr);
        if (sign === 0) sign = s; else if (s !== sign) { ok = false; break; }
      }
      if (!ok) continue;
      const qa = Math.abs(shoelace(pts));
      const markerA = areas.reduce((s, v) => s + v, 0) / 4;
      // perbandingan luas kotak penanda terhadap luas halaman (64 mm2 / 186x273 mm2 ~ 0.00126)
      const rel = markerA / qa;
      if (rel < 0.0004 || rel > 0.004) continue;
      combos.push({ pts, qa });
    }
    combos.sort((a, b) => b.qa - a.qa);
    const dstT = MARKERS;
    for (const cb of combos.slice(0, 800)) {
      let best = null;
      for (let rot = 0; rot < 4; rot++) {
        const img = [0, 1, 2, 3].map(i => [cb.pts[(i + rot) % 4].x, cb.pts[(i + rot) % 4].y]);
        const H = homography(dstT, img);
        if (!H) continue;
        const ori = meanAround(g, w, h, H, ORI[0], ORI[1], 1.2);
        const refs = [[45, 12], [105, 12], [165, 12], [12, 60], [198, 60], [105, 285]].map(([x, y]) => meanAround(g, w, h, H, x, y, 1.5));
        if (ori == null || refs.some(r => r == null)) continue;
        const ref = refs.sort((a, b) => b - a)[2];
        const ratio = ori / Math.max(1, ref);
        if (!best || ratio < best.ratio) best = { H, ratio, ref, rot };
      }
      if (best && best.ratio < 0.6 && verify(best.H, cb.pts, all)) return { H: best.H, corners: cb.pts };
    }
    return { error: combos.length ? 'Penanda arah lembar tidak terbaca. Pastikan seluruh lembar terlihat.' : 'Kotak hitam di 4 pojok tidak ditemukan.' };
  }

  function rectify(src, sw, sh, H) {
    const W = PAGE.w * S, Hh = PAGE.h * S;
    const out = new ImageData(W, Hh);
    const d = out.data;
    for (let v = 0; v < Hh; v++) {
      const Y = (v + 0.5) / S;
      for (let u = 0; u < W; u++) {
        const X = (u + 0.5) / S;
        const den = H[6] * X + H[7] * Y + H[8];
        const x = (H[0] * X + H[1] * Y + H[2]) / den - 0.5, y = (H[3] * X + H[4] * Y + H[5]) / den - 0.5;
        const o = (v * W + u) * 4;
        const x0 = Math.floor(x), y0 = Math.floor(y);
        if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) { d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = 255; continue; }
        const fx = x - x0, fy = y - y0;
        const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
        for (let c = 0; c < 3; c++) {
          d[o + c] = (src[i00 + c] * (1 - fx) + src[i10 + c] * fx) * (1 - fy) + (src[i01 + c] * (1 - fx) + src[i11 + c] * fx) * fy;
        }
        d[o + 3] = 255;
      }
    }
    return out;
  }

  // --- membaca bulatan pada gambar yang sudah diluruskan ---
  function makeReader(imgData) {
    const w = imgData.width, h = imgData.height;
    const g = toGray(imgData.data, w * h);
    const I = integral(g, w, h);
    const R = Math.round(7 * S);
    const bgCache = new Map();
    function bg(px, py) {
      const k = ((py >> 3) << 12) | (px >> 3);
      if (!bgCache.has(k)) bgCache.set(k, boxMean(I, w, h, px, py, R));
      return bgCache.get(k);
    }
    function isDark(px, py) {
      if (px < 0 || py < 0 || px >= w || py >= h) return 0;
      const v = g[py * w + px];
      return v < bg(px, py) * 0.68 ? 1 : 0;
    }
    function darkness(px, py) {
      if (px < 0 || py < 0 || px >= w || py >= h) return 0;
      return Math.max(0, 1 - g[py * w + px] / Math.max(1, bg(px, py)));
    }
    function fillRatio(xmm, ymm) {
      const cx = xmm * S, cy = ymm * S, rr = BR * 0.62 * S;
      let n = 0, d = 0;
      for (let y = Math.floor(cy - rr); y <= Math.ceil(cy + rr); y++) for (let x = Math.floor(cx - rr); x <= Math.ceil(cx + rr); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > rr * rr) continue;
        n++; d += isDark(x, y);
      }
      return n ? d / n : 0;
    }
    function ringScore(opts, dx, dy) {
      let s = 0, n = 0;
      for (const b of opts) for (let k = 0; k < 20; k++) {
        const a = k * Math.PI / 10;
        s += darkness(Math.round((b.x + dx + Math.cos(a) * 2.25) * S), Math.round((b.y + dy + Math.sin(a) * 2.25) * S));
        n++;
      }
      return s / n;
    }
    function refine(opts) {
      let best = { dx: 0, dy: 0, s: -1 };
      for (let dy = -2; dy <= 2.001; dy += 0.4) for (let dx = -2; dx <= 2.001; dx += 0.4) {
        const s = ringScore(opts, dx, dy) - 0.004 * (dx * dx + dy * dy);
        if (s > best.s) best = { dx, dy, s };
      }
      return best;
    }
    return { fillRatio, refine };
  }

  function median(a) { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; }

  function smoothOffsets(groups) {
    // groups: array of {col, offs:[{dx,dy}]} -> median window 5
    for (const arr of groups) {
      const raw = arr.map(o => ({ dx: o.dx, dy: o.dy }));
      arr.forEach((o, i) => {
        const win = raw.slice(Math.max(0, i - 2), i + 3);
        o.dx = median(win.map(p => p.dx)); o.dy = median(win.map(p => p.dy));
      });
    }
  }

  function decide(fills, multi) {
    const sel = [], unsure = [];
    fills.forEach((f, k) => { if (f >= MARK) sel.push(k); else if (f >= LOW) unsure.push(k); });
    if (multi) return { sel, flag: unsure.length > 0 };
    if (sel.length === 1 && !unsure.length) return { sel, flag: false };
    if (sel.length === 0 && !unsure.length) return { sel: [], flag: false, blank: true };
    if (sel.length === 0) {
      const k = unsure.reduce((a, b) => fills[b] > fills[a] ? b : a);
      return { sel: [k], flag: true };
    }
    if (sel.length === 1) return { sel, flag: true };
    const k = sel.reduce((a, b) => fills[b] > fills[a] ? b : a);
    return { sel: [k], flag: true, multi: true };
  }

  function readSheet(imgData, ex) {
    const L = computeLayout(ex);
    const rd = makeReader(imgData);
    // geser per baris
    const offs = L.items.map(it => rd.refine(it.opts));
    const cols = {};
    L.items.forEach((it, i) => { (cols[it.col] = cols[it.col] || []).push(offs[i]); });
    smoothOffsets(Object.values(cols));
    const aOffs = L.absen.map(r => rd.refine(r.opts));
    const raw = [];
    L.items.forEach((it, i) => raw.push(it.opts.map(b => rd.fillRatio(b.x + offs[i].dx, b.y + offs[i].dy))));
    const araw = L.absen.map((r, i) => r.opts.map(b => rd.fillRatio(b.x + aOffs[i].dx, b.y + aOffs[i].dy)));
    // garis dasar kertas kosong
    const all = raw.flat().concat(araw.flat()).sort((a, b) => a - b);
    const base = all.length ? all[Math.floor(all.length * 0.3)] : 0;
    const items = L.items.map((it, i) => {
      const fills = raw[i].map(f => Math.max(0, f - base));
      const d = decide(fills, it.type === 'pgk');
      return { sel: d.sel, flag: d.flag, fills: fills.map(f => +f.toFixed(3)), off: [offs[i].dx, offs[i].dy] };
    });
    const digits = araw.map(r => decide(r.map(f => Math.max(0, f - base)), false));
    let absen = null, absenFlag = false;
    if (digits.every(d => d.sel.length === 1)) absen = digits[0].sel[0] * 10 + digits[1].sel[0];
    else if (digits[0].sel.length === 0 && digits[1].sel.length === 1) absen = digits[1].sel[0];
    if (absen === 0) absen = null;
    if (digits.some(d => d.flag) || absen == null) absenFlag = true;
    return { items, absen, absenFlag, absenOff: aOffs.map(o => [o.dx, o.dy]) };
  }

  function canvasCrop(srcCanvas, xmm, ymm, wmm, hmm, scale = 1, q = 0.72) {
    const c = document.createElement('canvas');
    c.width = Math.round(wmm * S * scale); c.height = Math.round(hmm * S * scale);
    c.getContext('2d').drawImage(srcCanvas, xmm * S, ymm * S, wmm * S, hmm * S, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  }

  async function processFile(file, ex) {
    const cv = await fileToCanvas(file);
    return processCanvas(cv, ex);
  }

  function processCanvas(cv, ex) {
    const w = cv.width, h = cv.height;
    const rgba = cv.getContext('2d').getImageData(0, 0, w, h).data;
    const g = toGray(rgba, w * h);
    const loc = locatePage(g, w, h);
    if (loc.error) return { error: loc.error };
    const rect = rectify(rgba, w, h, loc.H);
    const pc = document.createElement('canvas');
    pc.width = rect.width; pc.height = rect.height;
    pc.getContext('2d').putImageData(rect, 0, 0);
    const res = readSheet(rect, ex);
    const L = computeLayout(ex);
    res.page = pc.toDataURL('image/jpeg', 0.7);
    res.nameCrop = canvasCrop(pc, L.nameBox.x, L.nameBox.y, L.nameBox.w, L.nameBox.h, 0.8);
    res.essayCrops = L.essays.map(e => canvasCrop(pc, e.x - 1, e.y - 1, e.w + 2, e.h + 2, 1, 0.75));
    return res;
  }

  return { processFile, processCanvas, fileToCanvas, S, homography, applyH };
})();
