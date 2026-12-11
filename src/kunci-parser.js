/**
 * kunci-parser.js — membaca teks kunci jawaban tanpa AI.
 * Contoh yang bisa dibaca:
 *   "1. B  2. C  3) a"   "1 B 11 C 21 A" (tabel)   "36. A, B, E"   "BCADEABCD"
 *   Bagian "Uraian/Essay": "1. 안녕하세요 ..." (baris berikutnya ikut soal itu)
 */
window.KunciParser = (function () {
  function parse(raw) {
    const text = String(raw || "").replace(/\r/g, "").replace(/[–—]/g, "-");
    const lines = text.split("\n");
    let mode = "pg";
    const mc = [];
    const complex = new Map();
    const essays = [];
    let curEssay = null;

    const pairRe = /(?:^|[^\d])(\d{1,3})\s*[.):=\-]?\s*((?:[A-Ea-e])(?:\s*(?:,|&|\/|\+|dan)\s*[A-Ea-e])*)(?![A-Za-z])/g;

    for (let line of lines) {
      const t = line.trim();
      if (!t) continue;
      if (/^(?:[A-Z]\.|[IVX]+\.)?\s*(uraian|essay|esai|isian|jawaban\s+singkat)/i.test(t) && t.length < 60) { mode = "essay"; curEssay = null; continue; }
      if (/kompleks|complex/i.test(t) && t.length < 60 && !/\d+\s*[.)]?\s*[A-E]\b/.test(t)) { mode = "pgk"; continue; }
      if (/pilihan\s+ganda|^pg\b/i.test(t) && t.length < 60 && !/\d+\s*[.)]?\s*[A-E]\b/.test(t)) { mode = "pg"; continue; }

      if (mode === "essay") {
        const m = t.match(/^(\d{1,2})\s*[.)]\s*(.*)$/);
        if (m) { curEssay = essays.length; essays.push(m[2].trim()); }
        else if (curEssay != null) essays[curEssay] += "\n" + t;
        else { curEssay = essays.length; essays.push(t); }
        continue;
      }

      let found = false;
      pairRe.lastIndex = 0;
      let m;
      while ((m = pairRe.exec(t))) {
        const no = parseInt(m[1], 10);
        if (!no || no > 200) continue;
        const letters = [...new Set(m[2].replace(/dan/gi, ",").toUpperCase().match(/[A-E]/g))];
        found = true;
        if (letters.length > 1 || mode === "pgk") complex.set(no, letters.join(", "));
        else mc[no - 1] = letters[0];
      }
      // baris berisi huruf saja, mis. "BCADE ABCDE"
      if (!found && /^[A-Ea-e\s,]+$/.test(t) && t.replace(/[^A-Ea-e]/g, "").length >= 3) {
        for (const ch of t.toUpperCase().replace(/[^A-E]/g, "")) mc.push(ch);
      }
    }

    // potong PG sampai nomor PG tertinggi yang bukan kompleks
    const mcKeys = [];
    const maxMc = mc.length;
    for (let i = 0; i < maxMc; i++) mcKeys.push(complex.has(i + 1) ? "" : (mc[i] || ""));
    // buang ekor kosong
    while (mcKeys.length && !mcKeys[mcKeys.length - 1]) mcKeys.pop();
    const complexKeys = [...complex.entries()].sort((a, b) => a[0] - b[0]).map(([no, ans]) => ({ no, ans }));
    return { mcKeys, complexKeys, essays: essays.map((e) => e.trim()).filter(Boolean) };
  }

  // ---- ambil teks dari file PDF / Word / TXT (dimuat saat dibutuhkan) ----
  function loadScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector(`script[src="${src}"]`)) return res();
      const s = document.createElement("script");
      s.src = src; s.onload = res; s.onerror = () => rej(new Error("Gagal memuat " + src + ". Perlu internet sekali untuk fitur ini."));
      document.head.appendChild(s);
    });
  }

  async function fileToText(file) {
    const name = (file.name || "").toLowerCase();
    if (name.endsWith(".pdf") || file.type === "application/pdf") {
      await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js");
      const pdfjs = window.pdfjsLib;
      pdfjs.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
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
      await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js");
      const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
      const xml = await zip.file("word/document.xml").async("string");
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
      const paras = [...doc.getElementsByTagNameNS(W, "p")];
      // nomor otomatis Word tidak ikut di teks: beri nomor sendiri per daftar
      let out = "";
      const counters = {};
      for (const p of paras) {
        let txt = [...p.getElementsByTagNameNS(W, "t")].map((t) => t.textContent).join("");
        const numPr = p.getElementsByTagNameNS(W, "numPr")[0];
        if (numPr && txt.trim()) {
          const id = numPr.getElementsByTagNameNS(W, "numId")[0]?.getAttribute("w:val") || "0";
          const lvl = numPr.getElementsByTagNameNS(W, "ilvl")[0]?.getAttribute("w:val") || "0";
          if (lvl === "0") { counters[id] = (counters[id] || 0) + 1; txt = counters[id] + ". " + txt; }
        }
        out += txt + "\n";
      }
      return out;
    }
    return await file.text();
  }

  return { parse, fileToText };
})();
