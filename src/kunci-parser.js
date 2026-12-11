/**
 * kunci-parser.js — membaca teks kunci jawaban tanpa AI.
 * Contoh yang bisa dibaca:
 *   "1. B  2. C  3) a"   "1 B 11 C 21 A" (tabel)   "36. A, B, E"   "BCADEABCD"
 *   Bagian "Uraian/Essay": "1. 안녕하세요 ..." (baris berikutnya ikut soal itu)
 */
window.KunciParser = (function () {
  const HDR_PREFIX = /^\s*(?:[A-Z]|[IVX]+)\s*[.)]\s*/;
  function sectionOf(line) {
    const t = line.trim().replace(HDR_PREFIX, "");
    if (t.length > 70 || /^\d/.test(t)) return null;
    if (/(pilihan\s+ganda|pg)\s*kompleks|complex/i.test(t)) return "pgk";
    if (/benar\s*(atau|\/|-|dan)?\s*salah|salah\s*(atau|\/|-)?\s*benar|true\s*(or|\/)?\s*false/i.test(t)) return "bs";
    if (/^(pilihan\s+ganda|pg\b|multiple\s+choice)/i.test(t)) return "pg";
    if (/^(uraian|essay|esai|isian|jawaban\s+singkat)/i.test(t)) return "essay";
    return null;
  }

  // Struktur soal (dari file soal Word/PDF): nomor-nomor PG, PG kompleks, B/S, dan teks uraian
  function structure(raw) {
    const lines = String(raw || "").replace(/\r/g, "").split("\n");
    let mode = "pg";
    const st = { pg: [], pgk: [], bs: [], essays: [] };
    let opt = 0, cur = null, qIndent = null;
    for (const line of lines) {
      const sec = sectionOf(line);
      if (sec) { mode = sec; cur = null; qIndent = null; continue; }
      const ind = line.match(/^\s*/)[0].length;
      if (/^[A-E]\s*[.)]/.test(line.trim())) opt++;
      const q = line.trim().match(/^(\d{1,3})\s*[.)]\s*(\S.*)$/);
      if (q && (qIndent == null || ind <= qIndent)) {
        qIndent = ind;
        if (mode === "essay") { cur = st.essays.length; st.essays.push(q[2].trim()); }
        else st[mode].push(+q[1]);
        continue;
      }
      if (mode === "essay" && cur != null && line.trim()) st.essays[cur] += "\n" + line.trim();
    }
    const nObj = st.pg.length + st.pgk.length + st.bs.length;
    st.isSoal = nObj >= 3 && opt >= nObj * 2;
    return st;
  }

  // Kunci jawaban (teks bebas): pasangan nomor + huruf, B/S, dan teks uraian
  function parse(raw) {
    const text = String(raw || "").replace(/\r/g, "").replace(/[–—]/g, "-");
    const lines = text.split("\n");
    let mode = "pg";
    const pairs = [], bs = [], essays = [], seq = [];
    let curEssay = null;
    const pairRe = /(?:^|[^\d])(\d{1,3})\s*[.):=\-]?\s*((?:[A-Ea-e])(?:\s*(?:,|&|\/|\+|dan)\s*[A-Ea-e])*)(?![A-Za-z])/g;
    const bsRe = /(?:^|[^\d])(\d{1,3})\s*[.):=\-]?\s*(benar|salah|true|false|[BS])(?![A-Za-z])/gi;
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      const sec = sectionOf(t);
      if (sec) { mode = sec; curEssay = null; continue; }
      if (mode === "essay") {
        const m = t.match(/^(\d{1,2})\s*[.)]\s*(.*)$/);
        if (m && !/^\s/.test(line)) { curEssay = essays.length; essays.push(m[2].trim()); }
        else if (curEssay != null) essays[curEssay] += "\n" + t;
        else { curEssay = essays.length; essays.push(t); }
        continue;
      }
      let found = false, m;
      bsRe.lastIndex = 0;
      while ((m = bsRe.exec(t))) {
        const w = m[2].toLowerCase();
        if (w.length > 1 || w === "s" || mode === "bs") { bs.push({ no: +m[1], val: /^(benar|true|b)$/.test(w) ? "B" : "S", explicit: w.length > 1 || w === "s" }); }
      }
      pairRe.lastIndex = 0;
      while ((m = pairRe.exec(t))) {
        const no = parseInt(m[1], 10);
        if (!no || no > 200) continue;
        const letters = [...new Set(m[2].replace(/dan/gi, ",").toUpperCase().match(/[A-E]/g))].sort();
        // tanpa judul bagian: setelah ada jawaban ganda (mis. "36. A, B, E"), nomor sesudahnya ikut PG kompleks
        if (letters.length > 1 && mode === "pg") mode = "pgk";
        pairs.push({ no, letters, mode });
        found = true;
      }
      if (!found && /^[A-Ea-e\s,]+$/.test(t) && t.replace(/[^A-Ea-e]/g, "").length >= 3) {
        for (const ch of t.toUpperCase().replace(/[^A-E]/g, "")) seq.push(ch);
      }
    }
    if (!pairs.length && seq.length) seq.forEach((ch, i) => pairs.push({ no: i + 1, letters: [ch], mode: "pg" }));
    return { pairs, bs, essays: essays.map((e) => e.trim()).filter(Boolean) };
  }

  // ---- ambil teks dari file PDF / Word / TXT (dimuat saat dibutuhkan) ----
  function loadScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector(`script[src="${src}"]`)) return res();
      const s = document.createElement("script");
      s.src = src; s.onload = res; s.onerror = () => rej(new Error("Gagal memuat " + src + ". Coba muat ulang aplikasi."));
      document.head.appendChild(s);
    });
  }

  async function fileToText(file) {
    const name = (file.name || "").toLowerCase();
    if (name.endsWith(".pdf") || file.type === "application/pdf") {
      await loadScript("lib/pdf.min.js");
      const pdfjs = window.pdfjsLib;
      pdfjs.GlobalWorkerOptions.workerSrc = "lib/pdf.worker.min.js";
      const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      let out = "";
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const tc = await page.getTextContent();
        // susun per baris berdasarkan posisi y
        const rows = new Map();
        for (const it of tc.items) {
          const y = Math.round(it.transform[5] / 3);
          if (!rows.has(y)) rows.set(y, []);
          rows.get(y).push({ x: it.transform[4], s: it.str });
        }
        [...rows.entries()].sort((a, b) => b[0] - a[0]).forEach(([, items]) => {
          out += items.sort((a, b) => a.x - b.x).map((i) => i.s).join(" ") + "\n";
        });
      }
      return out;
    }
    if (name.endsWith(".docx")) {
      await loadScript("lib/jszip.min.js");
      const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
      const xml = await zip.file("word/document.xml").async("string");
      const numXml = zip.file("word/numbering.xml") ? await zip.file("word/numbering.xml").async("string") : "";
      const dp = new DOMParser();
      const doc = dp.parseFromString(xml, "application/xml");
      const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
      const attr = (el, a) => el && (el.getAttributeNS(W, a) || el.getAttribute("w:" + a));
      const kids = (el, tag) => el ? [...el.getElementsByTagNameNS(W, tag)] : [];
      // format penomoran Word (1. / A. / a) / •) supaya nomor soal & huruf pilihan ikut terbaca
      const abs = {}, nums = {};
      if (numXml) {
        const nd = dp.parseFromString(numXml, "application/xml");
        for (const a of kids(nd, "abstractNum")) {
          const lv = {};
          for (const l of kids(a, "lvl")) lv[attr(l, "ilvl")] = { fmt: attr(kids(l, "numFmt")[0], "val"), text: attr(kids(l, "lvlText")[0], "val") || "", start: +(attr(kids(l, "start")[0], "val") || 1) };
          abs[attr(a, "abstractNumId")] = lv;
        }
        for (const n of kids(nd, "num")) {
          const so = {};
          for (const o of kids(n, "lvlOverride")) { const st = kids(o, "startOverride")[0]; if (st) so[attr(o, "ilvl")] = +attr(st, "val"); }
          nums[attr(n, "numId")] = { abs: attr(kids(n, "abstractNumId")[0], "val"), so };
        }
      }
      const counters = {}, seenNum = {};
      const fmtNum = (fmt, n) => fmt === "decimal" ? String(n) : fmt === "upperLetter" ? String.fromCharCode(64 + ((n - 1) % 26) + 1) : fmt === "lowerLetter" ? String.fromCharCode(96 + ((n - 1) % 26) + 1) : fmt === "upperRoman" ? ["I","II","III","IV","V","VI","VII","VIII","IX","X"][n - 1] || n : fmt === "lowerRoman" ? ["i","ii","iii","iv","v","vi","vii","viii","ix","x"][n - 1] || n : fmt === "bullet" ? "•" : String(n);
      let out = "";
      for (const p of kids(doc.documentElement, "p")) {
        let txt = kids(p, "t").map((t) => t.textContent).join("");
        const numPr = kids(p, "numPr")[0];
        if (numPr && txt.trim()) {
          const id = attr(kids(numPr, "numId")[0], "val") || "0";
          const lvl = attr(kids(numPr, "ilvl")[0], "val") || "0";
          const n = nums[id];
          const def = n && abs[n.abs] && abs[n.abs][lvl];
          if (def && def.fmt !== "none") {
            const key = n.abs + ":" + lvl;
            if (!seenNum[id + ":" + lvl] && n.so[lvl] != null) counters[key] = n.so[lvl] - 1;
            seenNum[id + ":" + lvl] = 1;
            if (counters[key] == null) counters[key] = def.start - 1;
            counters[key]++;
            // level lebih dalam mulai ulang
            for (const k of Object.keys(counters)) { const [a, l] = k.split(":"); if (a === n.abs && +l > +lvl) delete counters[k]; }
            const label = def.fmt === "bullet" ? "•" : def.text.replace(/%(\d)/g, (_, d) => fmtNum(abs[n.abs][String(+d - 1)]?.fmt || "decimal", +d - 1 == +lvl ? counters[key] : counters[n.abs + ":" + (+d - 1)] || 1));
            txt = "    ".repeat(+lvl) + label + " " + txt;
          }
        }
        out += txt + "\n";
      }
      return out;
    }
    return await file.text();
  }

  return { parse, structure, fileToText };
})();
