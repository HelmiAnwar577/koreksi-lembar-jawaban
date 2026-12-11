// ===== Aplikasi: penyimpanan, layar, penilaian =====
const DB = (() => {
  let dbp = null, mem = { exams: new Map(), sheets: new Map() };
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res) => {
      try {
        const r = indexedDB.open('koreksi-lj', 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          d.createObjectStore('exams', { keyPath: 'id' });
          const s = d.createObjectStore('sheets', { keyPath: 'id' });
          s.createIndex('exam', 'examId');
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(null);
      } catch (e) { res(null); }
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await open();
    if (!d) return fn(null);
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const st = t.objectStore(store);
      let out;
      Promise.resolve(fn(st)).then(v => out = v);
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
    });
  }
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    async persistent() { const d = await open(); return !!d; },
    async put(store, obj) {
      const d = await open();
      if (!d) { mem[store].set(obj.id, structuredClone(obj)); return; }
      return tx(store, 'readwrite', st => req(st.put(obj)));
    },
    async del(store, id) {
      const d = await open();
      if (!d) { mem[store].delete(id); return; }
      return tx(store, 'readwrite', st => req(st.delete(id)));
    },
    async get(store, id) {
      const d = await open();
      if (!d) return structuredClone(mem[store].get(id));
      return tx(store, 'readonly', st => req(st.get(id)));
    },
    async all(store) {
      const d = await open();
      if (!d) return [...mem[store].values()].map(v => structuredClone(v));
      return tx(store, 'readonly', st => req(st.getAll()));
    },
    async sheetsOf(examId) {
      const d = await open();
      if (!d) return [...mem.sheets.values()].filter(s => s.examId === examId).map(v => structuredClone(v));
      return tx('sheets', 'readonly', st => req(st.index('exam').getAll(examId)));
    },
  };
})();

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const $ = (s, el = document) => el.querySelector(s);
const h = (s) => esc(s);

function newExam() {
  return {
    id: uid(), title: 'ASESMEN SUMATIF AKHIR SEMESTER', mapel: '', kelas: '', created: Date.now(),
    opts: 5, nPG: 35, nPGK: 5, nBS: 0, essayMax: [10, 10, 10, 10, 10],
    w: { pg: 1, pgk: 2, bs: 1 }, pgkMode: 'all', key: [], students: [],
  };
}

function itemTypeName(t) { return { pg: 'PG', pgk: 'PG Kompleks', bs: 'Benar/Salah' }[t]; }

// ---------- penilaian ----------
function scoreSheet(ex, sh) {
  const items = buildItems(ex);
  const res = { pg: 0, pgk: 0, bs: 0, essay: 0, essayDone: true, per: [] };
  items.forEach((it, i) => {
    const key = ex.key[i] || [];
    const sel = (sh.items[i] && sh.items[i].sel) || [];
    if (!key.length) { res.per.push(null); return; }
    let c = 0;
    if (it.type === 'pgk') {
      if (ex.pgkMode === 'partial') {
        const good = sel.filter(k => key.includes(k)).length, bad = sel.filter(k => !key.includes(k)).length;
        c = Math.max(0, (good - bad) / key.length);
      } else c = (sel.length === key.length && sel.every(k => key.includes(k))) ? 1 : 0;
    } else c = (sel.length === 1 && sel[0] === key[0]) ? 1 : 0;
    res[it.type] += c;
    res.per.push(c);
  });
  (ex.essayMax || []).forEach((m, i) => {
    const v = sh.essayScores ? sh.essayScores[i] : null;
    if (v == null || v === '') res.essayDone = false; else res.essay += +v;
  });
  const max = ex.nPG * ex.w.pg + ex.nPGK * ex.w.pgk + ex.nBS * ex.w.bs + (ex.essayMax || []).reduce((a, b) => a + (+b || 0), 0);
  res.total = res.pg * ex.w.pg + res.pgk * ex.w.pgk + res.bs * ex.w.bs + res.essay;
  res.max = max;
  res.nilai = max ? Math.round(res.total / max * 1000) / 10 : 0;
  res.flags = sh.items.filter(x => x.flag).length + (sh.absenFlag ? 1 : 0);
  return res;
}

function keyComplete(ex) {
  const n = ex.nPG + ex.nPGK + ex.nBS;
  let done = 0;
  for (let i = 0; i < n; i++) if (ex.key[i] && ex.key[i].length) done++;
  return { done, n };
}

// ---------- tampilan ----------
const state = { exam: null, view: 'home', sheetId: null };
const app = () => $('#app');

function nav(view, extra = {}) { Object.assign(state, { view }, extra); render(); window.scrollTo(0, 0); }

async function render() {
  const v = state.view;
  if (v === 'home') return renderHome();
  if (!state.exam) return nav('home');
  if (v === 'exam') return renderExam();
  if (v === 'settings') return renderSettings();
  if (v === 'key') return renderKey();
  if (v === 'students') return renderStudents();
  if (v === 'print') return renderPrint();
  if (v === 'scan') return renderScan();
  if (v === 'review') return renderReview();
  if (v === 'recap') return renderRecap();
}

function topbar(title, back) {
  return `<header class="top">${back ? `<button class="back" data-nav="${back}">‹</button>` : ''}<h1>${h(title)}</h1></header>`;
}

function bindNav(root) {
  root.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => nav(b.dataset.nav));
}

async function renderHome() {
  const exams = (await DB.all('exams')).sort((a, b) => b.created - a.created);
  const persistent = await DB.persistent();
  const el = app();
  el.innerHTML = topbar('Koreksi Lembar Jawaban') + `
  <main>
    ${persistent ? '' : '<p class="warn">Penyimpanan perangkat tidak tersedia di sini. Data hilang jika halaman ditutup. Gunakan tombol Cadangkan untuk menyimpan.</p>'}
    <button class="primary big" id="new">+ Ujian baru</button>
    <div class="list">${exams.map(e => `<button class="card" data-id="${e.id}"><b>${h(e.mapel || 'Tanpa nama')}</b><span>${h(e.kelas)} · ${h(e.title)}</span></button>`).join('') || '<p class="muted">Belum ada ujian. Buat ujian baru, isi kunci jawaban, cetak lembar jawaban, lalu scan.</p>'}</div>
    <details class="help"><summary>Cara pakai</summary><ol>
      <li>Buat ujian, isi jumlah soal tiap jenis.</li>
      <li>Isi kunci jawaban dan (opsional) daftar nama siswa sesuai nomor absen.</li>
      <li>Cetak lembar jawaban dari aplikasi ini. Siswa menghitamkan nomor absen dan jawabannya.</li>
      <li>Scan: foto tiap lembar dari atas, seluruh lembar dan 4 kotak hitam harus terlihat.</li>
      <li>Periksa nomor yang ditandai kuning, beri nilai uraian, lalu lihat rekap dan unduh Excel.</li>
    </ol></details>
    <div class="row"><button id="backup">Cadangkan semua data</button><label class="btn">Pulihkan cadangan<input type="file" id="restore" accept=".json,application/json" hidden></label></div>
  </main>`;
  $('#new').onclick = async () => { const ex = newExam(); await DB.put('exams', ex); state.exam = ex; nav('settings'); };
  el.querySelectorAll('.card').forEach(c => c.onclick = async () => { state.exam = await DB.get('exams', c.dataset.id); nav('exam'); });
  $('#backup').onclick = backupAll;
  $('#restore').onchange = e => restoreAll(e.target.files[0]);
}

async function renderExam() {
  const ex = state.exam;
  const sheets = await DB.sheetsOf(ex.id);
  const kc = keyComplete(ex);
  const flagged = sheets.filter(s => scoreSheet(ex, s).flags > 0 && !s.reviewed).length;
  const essayTodo = ex.essayMax.length ? sheets.filter(s => !scoreSheet(ex, s).essayDone).length : 0;
  const el = app();
  el.innerHTML = topbar(ex.mapel || 'Ujian', 'home') + `
  <main>
    <p class="muted">${h(ex.kelas)} · ${ex.nPG} PG, ${ex.nPGK} PG kompleks, ${ex.nBS} benar/salah, ${ex.essayMax.length} uraian</p>
    <div class="steps">
      <button data-nav="settings"><span>1</span>Pengaturan soal</button>
      <button data-nav="key"><span>2</span>Kunci jawaban <em class="${kc.done < kc.n ? 'bad' : 'ok'}">${kc.done}/${kc.n}</em></button>
      <button data-nav="students"><span>3</span>Daftar siswa <em>${ex.students.filter(Boolean).length} nama</em></button>
      <button data-nav="print"><span>4</span>Cetak lembar jawaban</button>
      <button data-nav="scan" class="primary"><span>5</span>Scan lembar jawaban <em>${sheets.length} lembar</em></button>
      <button data-nav="recap"><span>6</span>Periksa & rekap nilai ${flagged ? `<em class="bad">${flagged} perlu dicek</em>` : ''} ${essayTodo ? `<em class="bad">${essayTodo} uraian belum dinilai</em>` : ''}</button>
    </div>
    <button class="danger" id="delExam">Hapus ujian ini</button>
  </main>`;
  bindNav(el);
  $('#delExam').onclick = async () => {
    if (!confirm('Hapus ujian ini beserta semua hasil scan?')) return;
    for (const s of sheets) await DB.del('sheets', s.id);
    await DB.del('exams', ex.id); state.exam = null; nav('home');
  };
}

function renderSettings() {
  const ex = state.exam;
  const el = app();
  el.innerHTML = topbar('Pengaturan soal', 'exam') + `
  <main><form id="f" class="form">
    <label>Mata pelajaran<input name="mapel" value="${h(ex.mapel)}" placeholder="Bahasa Korea"></label>
    <label>Kelas<input name="kelas" value="${h(ex.kelas)}" placeholder="XI TKR"></label>
    <label>Judul di lembar jawaban<input name="title" value="${h(ex.title)}"></label>
    <label>Jumlah pilihan jawaban<select name="opts"><option value="4" ${ex.opts == 4 ? 'selected' : ''}>4 (A–D)</option><option value="5" ${ex.opts == 5 ? 'selected' : ''}>5 (A–E)</option></select></label>
    <div class="grid3">
      <label>PG biasa<input name="nPG" type="number" min="0" max="120" value="${ex.nPG}"></label>
      <label>PG kompleks<input name="nPGK" type="number" min="0" max="60" value="${ex.nPGK}"></label>
      <label>Benar/Salah<input name="nBS" type="number" min="0" max="60" value="${ex.nBS}"></label>
    </div>
    <div class="grid3">
      <label>Skor per PG<input name="wpg" type="number" step="0.5" min="0" value="${ex.w.pg}"></label>
      <label>Skor per PG kompleks<input name="wpgk" type="number" step="0.5" min="0" value="${ex.w.pgk}"></label>
      <label>Skor per B/S<input name="wbs" type="number" step="0.5" min="0" value="${ex.w.bs}"></label>
    </div>
    <label>Penilaian PG kompleks<select name="pgkMode">
      <option value="all" ${ex.pgkMode === 'all' ? 'selected' : ''}>Skor penuh hanya jika semua pilihan tepat</option>
      <option value="partial" ${ex.pgkMode === 'partial' ? 'selected' : ''}>Skor sebagian (benar dikurangi salah)</option></select></label>
    <label>Uraian: skor maksimal tiap soal, pisahkan dengan koma (kosongkan jika tidak ada)<input name="essay" value="${ex.essayMax.join(', ')}" placeholder="10, 10, 10"></label>
    <p class="muted" id="sum"></p>
    <p class="warn" id="lay" hidden></p>
    <button class="primary big" type="submit">Simpan</button>
  </form></main>`;
  bindNav(el);
  const f = $('#f');
  const read = () => {
    const d = Object.fromEntries(new FormData(f));
    return {
      ...ex, mapel: d.mapel.trim(), kelas: d.kelas.trim(), title: d.title.trim(), opts: +d.opts,
      nPG: Math.max(0, +d.nPG | 0), nPGK: Math.max(0, +d.nPGK | 0), nBS: Math.max(0, +d.nBS | 0),
      w: { pg: +d.wpg || 0, pgk: +d.wpgk || 0, bs: +d.wbs || 0 }, pgkMode: d.pgkMode,
      essayMax: d.essay.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean).map(Number).filter(n => n > 0),
    };
  };
  const upd = () => {
    const e = read();
    const max = e.nPG * e.w.pg + e.nPGK * e.w.pgk + e.nBS * e.w.bs + e.essayMax.reduce((a, b) => a + b, 0);
    $('#sum').textContent = `Skor maksimal ${max}. Nilai akhir = skor ÷ ${max} × 100.`;
    const L = computeLayout(e);
    const lay = $('#lay');
    const tooMany = L.gridBottom > 262 || (e.essayMax.length && L.essayTooSmall);
    lay.hidden = !tooMany;
    lay.textContent = 'Soal terlalu banyak untuk satu halaman: kotak uraian akan terlalu kecil. Kurangi jumlah soal atau uraian.';
  };
  f.oninput = upd; upd();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const e = read();
    const sheets = await DB.sheetsOf(ex.id);
    const changed = e.nPG !== ex.nPG || e.nPGK !== ex.nPGK || e.nBS !== ex.nBS || e.opts !== ex.opts || e.essayMax.length !== ex.essayMax.length;
    if (changed && sheets.length && !confirm('Jumlah soal berubah. Lembar yang sudah di-scan perlu di-scan ulang. Lanjutkan?')) return;
    if (e.nPG !== ex.nPG || e.nPGK !== ex.nPGK || e.nBS !== ex.nBS) {
      // pertahankan kunci per bagian
      const old = ex.key;
      e.key = [...old.slice(0, Math.min(ex.nPG, e.nPG)), ...Array(Math.max(0, e.nPG - ex.nPG)).fill(null),
        ...old.slice(ex.nPG, ex.nPG + Math.min(ex.nPGK, e.nPGK)), ...Array(Math.max(0, e.nPGK - ex.nPGK)).fill(null),
        ...old.slice(ex.nPG + ex.nPGK, ex.nPG + ex.nPGK + Math.min(ex.nBS, e.nBS)), ...Array(Math.max(0, e.nBS - ex.nBS)).fill(null)];
    }
    state.exam = e; await DB.put('exams', e); nav('exam');
  };
}

function renderKey() {
  const ex = state.exam;
  const items = buildItems(ex);
  const el = app();
  let lastType = null;
  const rows = items.map((it, i) => {
    const head = it.type !== lastType ? `<h3>${itemTypeName(it.type)}${it.type === 'pgk' ? ' (pilih semua yang benar)' : ''}</h3>` : '';
    lastType = it.type;
    const key = ex.key[i] || [];
    const labels = it.type === 'bs' ? ['B', 'S'] : LETTERS.slice(0, it.n).split('');
    return `${head}<div class="krow" data-i="${i}"><span class="qn">${it.q}</span>${labels.map((l, k) => `<button class="opt ${key.includes(k) ? 'on' : ''} ${it.type === 'pgk' ? 'sq' : ''}" data-k="${k}">${l}</button>`).join('')}</div>`;
  }).join('');
  el.innerHTML = topbar('Kunci jawaban', 'exam') + `
  <main>
    ${ex.nPG ? `<details class="help"><summary>Ketik cepat kunci PG biasa</summary><p class="muted">Contoh: BCADE ABBCD … (spasi diabaikan)</p><input id="fast" placeholder="BCADE..." autocapitalize="characters"><button id="fastgo">Terapkan</button></details>` : ''}
    <div class="keys">${rows}</div>
    <button class="primary big" data-nav="exam">Selesai</button>
  </main>`;
  bindNav(el);
  el.querySelectorAll('.krow').forEach(r => r.onclick = async (ev) => {
    const b = ev.target.closest('.opt'); if (!b) return;
    const i = +r.dataset.i, k = +b.dataset.k, it = items[i];
    let key = ex.key[i] || [];
    if (it.type === 'pgk') key = key.includes(k) ? key.filter(x => x !== k) : [...key, k].sort();
    else key = key[0] === k ? [] : [k];
    ex.key[i] = key;
    r.querySelectorAll('.opt').forEach(o => o.classList.toggle('on', key.includes(+o.dataset.k)));
    await DB.put('exams', ex);
  });
  const fg = $('#fastgo');
  if (fg) fg.onclick = async () => {
    const s = $('#fast').value.toUpperCase().replace(/[^A-E]/g, '');
    for (let i = 0; i < Math.min(s.length, ex.nPG); i++) {
      const k = LETTERS.indexOf(s[i]); if (k < ex.opts) ex.key[i] = [k];
    }
    await DB.put('exams', ex); renderKey();
  };
}

function renderStudents() {
  const ex = state.exam;
  const el = app();
  el.innerHTML = topbar('Daftar siswa', 'exam') + `
  <main>
    <p class="muted">Satu nama per baris, urut sesuai nomor absen (baris 1 = absen 1). Bisa ditempel dari Excel. Opsional: tanpa daftar ini, rekap memakai nomor absen saja.</p>
    <textarea id="names" rows="18" placeholder="Adi Saputra&#10;Budi ...">${h(ex.students.join('\n'))}</textarea>
    <button class="primary big" id="save">Simpan</button>
  </main>`;
  bindNav(el);
  $('#save').onclick = async () => {
    ex.students = $('#names').value.split('\n').map(s => s.replace(/^\s*\d+[.)\t ]+/, '').trim());
    while (ex.students.length && !ex.students[ex.students.length - 1]) ex.students.pop();
    await DB.put('exams', ex); nav('exam');
  };
}

function renderPrint() {
  const ex = state.exam;
  const el = app();
  el.innerHTML = topbar('Cetak lembar jawaban', 'exam') + `
  <main>
    <p class="muted">Cetak di kertas A4 tanpa diperkecil (skala 100% / "Actual size"). Bisa juga disimpan sebagai PDF lalu dicetak/difotokopi. Fotokopi boleh, asal kotak hitam di pojok tetap jelas.</p>
    <button class="primary big" id="doPrint">Cetak / Simpan PDF</button>
    <div class="sheetPreview">${sheetSVG(ex)}</div>
  </main>`;
  bindNav(el);
  $('#doPrint').onclick = () => {
    const pa = $('#printArea');
    pa.innerHTML = sheetSVG(ex);
    window.print();
  };
}

function nameOf(ex, absen) { return absen ? (ex.students[absen - 1] || '') : ''; }

async function renderScan() {
  const ex = state.exam;
  const kc = keyComplete(ex);
  const el = app();
  el.innerHTML = topbar('Scan lembar jawaban', 'exam') + `
  <main>
    ${kc.done < kc.n ? `<p class="warn">Kunci jawaban baru ${kc.done} dari ${kc.n}. Scan tetap bisa, nilai dihitung ulang setelah kunci lengkap.</p>` : ''}
    <div class="tips"><b>Tips foto:</b> letakkan lembar di meja yang kontras/gelap, foto dari atas, cahaya cukup tanpa bayangan HP, dan pastikan 4 kotak hitam terlihat.</div>
    <label class="btn primary big">📷 Foto lembar (kamera)<input type="file" id="cam" accept="image/*" capture="environment" hidden></label>
    <label class="btn big">🖼️ Pilih banyak foto dari galeri<input type="file" id="gal" accept="image/*" multiple hidden></label>
    <div id="queue"></div>
    <h3>Hasil scan</h3>
    <div id="results" class="list"></div>
    <button class="big" data-nav="recap">Lanjut ke periksa & rekap</button>
  </main>`;
  bindNav(el);
  $('#cam').onchange = e => handleFiles([...e.target.files], e.target);
  $('#gal').onchange = e => handleFiles([...e.target.files], e.target);
  await listResults();
}

async function listResults() {
  const ex = state.exam;
  const box = $('#results'); if (!box) return;
  const sheets = (await DB.sheetsOf(ex.id)).sort((a, b) => (a.absen || 999) - (b.absen || 999));
  const counts = {};
  sheets.forEach(s => { if (s.absen) counts[s.absen] = (counts[s.absen] || 0) + 1; });
  box.innerHTML = sheets.map(s => {
    const sc = scoreSheet(ex, s);
    const dup = s.absen && counts[s.absen] > 1;
    return `<button class="card res" data-id="${s.id}"><img src="${s.nameCrop}" alt=""><span><b>${s.absen ? 'Absen ' + s.absen : 'Absen ?'}</b> ${h(nameOf(ex, s.absen))}<br>
      Nilai ${sc.nilai}${sc.essayDone ? '' : ' (uraian belum)'} ${sc.flags && !s.reviewed ? `<em class="bad">${sc.flags} perlu dicek</em>` : ''} ${dup ? '<em class="bad">absen ganda</em>' : ''}</span></button>`;
  }).join('') || '<p class="muted">Belum ada.</p>';
  box.querySelectorAll('.res').forEach(c => c.onclick = () => nav('review', { sheetId: c.dataset.id, back: 'scan' }));
}

let busy = Promise.resolve();
function handleFiles(files, input) {
  const ex = state.exam;
  const q = $('#queue');
  for (const f of files) {
    const row = document.createElement('div');
    row.className = 'qitem'; row.textContent = `⏳ ${f.name || 'foto'} — menunggu…`;
    q.prepend(row);
    busy = busy.then(async () => {
      row.textContent = `⚙️ ${f.name || 'foto'} — membaca…`;
      await new Promise(r => setTimeout(r, 30));
      try {
        const r = await OMR.processFile(f, ex);
        if (r.error) { row.className = 'qitem err'; row.textContent = `❌ ${f.name || 'foto'}: ${r.error} Foto ulang dengan seluruh lembar terlihat.`; return; }
        const sh = { id: uid(), examId: ex.id, ts: Date.now(), ...r, essayScores: ex.essayMax.map(() => null), reviewed: false };
        await DB.put('sheets', sh);
        const sc = scoreSheet(ex, sh);
        row.className = 'qitem ' + (sc.flags ? 'warnrow' : 'okrow');
        row.textContent = `${sc.flags ? '⚠️' : '✅'} Absen ${sh.absen ?? '?'} ${nameOf(ex, sh.absen)} — nilai sementara ${sc.nilai}${sc.flags ? `, ${sc.flags} perlu dicek` : ''}`;
        await listResults();
      } catch (err) {
        console.error(err);
        row.className = 'qitem err'; row.textContent = `❌ ${f.name || 'foto'}: gagal dibaca (${err.message || err}).`;
      }
    });
  }
  input.value = '';
}

async function renderReview() {
  const ex = state.exam;
  const sh = await DB.get('sheets', state.sheetId);
  if (!sh) return nav('recap');
  const L = computeLayout(ex);
  const sc = scoreSheet(ex, sh);
  const flagged = L.items.map((it, i) => i).filter(i => sh.items[i].flag);
  const el = app();
  const sel = (i) => sh.items[i].sel;
  const labelsOf = it => it.type === 'bs' ? ['B', 'S'] : LETTERS.slice(0, it.n).split('');
  const rowEditor = (i) => {
    const it = L.items[i];
    const key = ex.key[i] || [];
    return `<div class="fix" data-i="${i}"><div class="crop" style="background-image:url(${sh.page});background-size:${210 * 3}px ${297 * 3}px;background-position:-${(it.nx - 8) * 3}px -${(it.y - 4) * 3}px;width:${(it.opts[it.opts.length - 1].x - it.nx + 13) * 3}px;height:${8 * 3}px"></div>
      <div class="krow"><span class="qn">${it.q}</span>${labelsOf(it).map((l, k) => `<button class="opt ${sel(i).includes(k) ? 'on' : ''} ${it.type === 'pgk' ? 'sq' : ''}" data-k="${k}">${l}</button>`).join('')}
      <span class="muted small">kunci: ${key.map(k => labelsOf(it)[k]).join(',') || '-'}</span></div></div>`;
  };
  el.innerHTML = topbar(`Periksa lembar`, state.back || 'recap') + `
  <main>
    <div class="idrow"><img src="${sh.nameCrop}" class="namecrop" alt="">
      <label>No. absen <input type="number" id="absen" min="1" max="99" value="${sh.absen ?? ''}" class="${sh.absenFlag ? 'flagged' : ''}"></label>
      <span id="nm" class="muted">${h(nameOf(ex, sh.absen))}</span></div>
    <p><b>Nilai: <span id="nilai">${sc.nilai}</span></b> <span class="muted">(PG ${sc.pg}/${ex.nPG}${ex.nPGK ? `, PGK ${+sc.pgk.toFixed(2)}/${ex.nPGK}` : ''}${ex.nBS ? `, B/S ${sc.bs}/${ex.nBS}` : ''}${ex.essayMax.length ? `, uraian ${sc.essay}` : ''})</span></p>
    <h3>${flagged.length ? `⚠️ ${flagged.length} nomor perlu dicek` : '✅ Tidak ada tanda yang meragukan'}</h3>
    ${flagged.length ? '<p class="muted">Lihat potongan foto, lalu tap jawaban yang benar (tap lagi untuk mengosongkan).</p>' : ''}
    <div id="flagged">${flagged.map(rowEditor).join('')}</div>
    ${ex.essayMax.length ? `<h3>Nilai uraian</h3>${ex.essayMax.map((m, i) => `<div class="essay"><img src="${sh.essayCrops[i]}" alt="Uraian ${i + 1}" class="zoomable">
      <div class="erow"><b>No. ${i + 1}</b> skor <input type="number" class="es" data-i="${i}" min="0" max="${m}" step="0.5" value="${sh.essayScores[i] ?? ''}"> / ${m}
      <span class="quick">${Array.from({ length: Math.min(m, 10) + 1 }, (_, v) => Math.round(v * m / Math.min(m, 10) * 2) / 2).map(v => `<button data-i="${i}" data-v="${v}">${v}</button>`).join('')}</span></div></div>`).join('')}` : ''}
    <details><summary>Lihat & ubah semua jawaban</summary><div id="allrows">${L.items.map((it, i) => rowEditor(i)).join('')}</div></details>
    <details><summary>Lihat foto lembar</summary><img src="${sh.page}" class="fullpage zoomable" alt=""></details>
    <div class="row"><button class="primary big" id="done">Simpan & selesai</button><button class="danger" id="del">Hapus lembar</button></div>
  </main>`;
  bindNav(el);
  const save = async () => {
    await DB.put('sheets', sh);
    const s2 = scoreSheet(ex, sh);
    $('#nilai').textContent = s2.nilai;
  };
  el.querySelectorAll('.fix').forEach(r => r.onclick = async (ev) => {
    const b = ev.target.closest('.opt'); if (!b) return;
    const i = +r.dataset.i, k = +b.dataset.k, it = L.items[i];
    let s = sh.items[i].sel;
    if (it.type === 'pgk') s = s.includes(k) ? s.filter(x => x !== k) : [...s, k].sort();
    else s = s[0] === k ? [] : [k];
    sh.items[i].sel = s; sh.items[i].flag = false;
    el.querySelectorAll(`.fix[data-i="${i}"] .opt`).forEach(o => o.classList.toggle('on', s.includes(+o.dataset.k)));
    await save();
  });
  $('#absen').oninput = async (e) => {
    const v = parseInt(e.target.value, 10);
    sh.absen = v > 0 ? v : null; sh.absenFlag = !sh.absen;
    e.target.classList.toggle('flagged', sh.absenFlag);
    $('#nm').textContent = nameOf(ex, sh.absen);
    await save();
  };
  el.querySelectorAll('.es').forEach(inp => inp.oninput = async () => {
    const i = +inp.dataset.i; const m = ex.essayMax[i];
    let v = inp.value === '' ? null : Math.min(m, Math.max(0, +inp.value));
    sh.essayScores[i] = v; await save();
  });
  el.querySelectorAll('.quick button').forEach(b => b.onclick = async () => {
    const i = +b.dataset.i; sh.essayScores[i] = +b.dataset.v;
    el.querySelector(`.es[data-i="${i}"]`).value = b.dataset.v; await save();
  });
  el.querySelectorAll('.zoomable').forEach(img => img.onclick = () => img.classList.toggle('zoomed'));
  $('#done').onclick = async () => {
    sh.items.forEach(x => x.flag = false);
    if (sh.absen) sh.absenFlag = false;
    sh.reviewed = true; await DB.put('sheets', sh);
    // lanjut ke lembar berikutnya yang perlu dicek
    const all = (await DB.sheetsOf(ex.id)).sort((a, b) => (a.absen || 999) - (b.absen || 999));
    const next = all.find(s => s.id !== sh.id && (!s.reviewed && scoreSheet(ex, s).flags > 0 || !scoreSheet(ex, s).essayDone));
    if (next && confirm('Lanjut ke lembar berikutnya yang belum selesai?')) nav('review', { sheetId: next.id });
    else nav(state.back || 'recap');
  };
  $('#del').onclick = async () => { if (confirm('Hapus hasil scan lembar ini?')) { await DB.del('sheets', sh.id); nav(state.back || 'recap'); } };
}

async function renderRecap() {
  const ex = state.exam;
  const sheets = (await DB.sheetsOf(ex.id)).sort((a, b) => (a.absen || 999) - (b.absen || 999));
  const items = buildItems(ex);
  const scored = sheets.map(s => ({ s, sc: scoreSheet(ex, s) }));
  const vals = scored.map(x => x.sc.nilai);
  const avg = vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : '-';
  const kc = keyComplete(ex);
  const counts = {};
  sheets.forEach(s => { if (s.absen) counts[s.absen] = (counts[s.absen] || 0) + 1; });
  const scanned = new Set(sheets.map(s => s.absen));
  const missing = ex.students.map((n, i) => n && !scanned.has(i + 1) ? `${i + 1}. ${n}` : null).filter(Boolean);
  // analisis butir
  const per = items.map((it, i) => {
    const v = scored.map(x => x.sc.per[i]).filter(x => x != null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 100) : null;
  });
  const el = app();
  el.innerHTML = topbar('Rekap nilai', 'exam') + `
  <main>
    ${kc.done < kc.n ? `<p class="warn">Kunci jawaban belum lengkap (${kc.done}/${kc.n}).</p>` : ''}
    <div class="stats"><div><b>${sheets.length}</b>lembar</div><div><b>${avg}</b>rata-rata</div><div><b>${vals.length ? Math.max(...vals) : '-'}</b>tertinggi</div><div><b>${vals.length ? Math.min(...vals) : '-'}</b>terendah</div></div>
    ${missing.length ? `<details class="warn"><summary>${missing.length} siswa belum di-scan</summary>${missing.map(h).join('<br>')}</details>` : ''}
    <div class="tablewrap"><table><thead><tr><th>Abs</th><th>Nama</th><th>PG</th>${ex.nPGK ? '<th>PGK</th>' : ''}${ex.nBS ? '<th>B/S</th>' : ''}${ex.essayMax.length ? '<th>Urai</th>' : ''}<th>Nilai</th><th></th></tr></thead><tbody>
    ${scored.map(({ s, sc }) => `<tr data-id="${s.id}"><td>${s.absen ?? '?'}</td><td>${h(nameOf(ex, s.absen))}</td><td>${sc.pg}</td>${ex.nPGK ? `<td>${+sc.pgk.toFixed(2)}</td>` : ''}${ex.nBS ? `<td>${sc.bs}</td>` : ''}${ex.essayMax.length ? `<td>${sc.essayDone ? sc.essay : '<em class="bad">belum</em>'}</td>` : ''}<td><b>${sc.nilai}</b></td><td>${(sc.flags && !s.reviewed) ? '⚠️' : ''}${s.absen && counts[s.absen] > 1 ? '‼️' : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="muted small">Tap baris untuk memeriksa/mengubah. ⚠️ = ada tanda meragukan, ‼️ = nomor absen ganda.</p>
    <div class="row"><button class="primary" id="csv">⬇️ Unduh Excel (CSV)</button><button id="pr">🖨️ Cetak rekap</button></div>
    <h3>Analisis soal (% siswa menjawab benar)</h3>
    <div class="ana">${items.map((it, i) => `<span class="${per[i] == null ? '' : per[i] < 40 ? 'hard' : per[i] > 80 ? 'easy' : ''}">${it.q}<b>${per[i] == null ? '-' : per[i] + '%'}</b></span>`).join('')}</div>
    <p class="muted small">Merah: kurang dari 40% benar (soal sulit / periksa kunci). Hijau: lebih dari 80%.</p>
  </main>`;
  bindNav(el);
  el.querySelectorAll('tr[data-id]').forEach(r => r.onclick = () => nav('review', { sheetId: r.dataset.id, back: 'recap' }));
  $('#csv').onclick = () => exportCSV(ex, scored, items);
  $('#pr').onclick = () => { $('#printArea').innerHTML = `<div class="printRecap"><h2>Rekap nilai ${h(ex.mapel)} ${h(ex.kelas)}</h2>${el.querySelector('.tablewrap').innerHTML}</div>`; window.print(); };
}

function exportCSV(ex, scored, items) {
  const sep = ';';
  const num = v => String(v).replace('.', ',');
  const labelsOf = it => it.type === 'bs' ? ['B', 'S'] : LETTERS.slice(0, it.n).split('');
  const head = ['No Absen', 'Nama', 'Benar PG', ...(ex.nPGK ? ['Skor PGK'] : []), ...(ex.nBS ? ['Benar B/S'] : []), ...ex.essayMax.map((m, i) => `Uraian ${i + 1} (maks ${m})`), 'Skor total', 'Skor maksimal', 'Nilai', ...items.map(it => `Soal ${it.q}`)];
  const lines = ['sep=;', head.join(sep)];
  for (const { s, sc } of scored) {
    lines.push([s.absen ?? '', `"${(nameOf(ex, s.absen) || '').replace(/"/g, '""')}"`, sc.pg, ...(ex.nPGK ? [num(+sc.pgk.toFixed(2))] : []), ...(ex.nBS ? [sc.bs] : []),
      ...ex.essayMax.map((m, i) => s.essayScores[i] ?? ''), num(+sc.total.toFixed(2)), sc.max, num(sc.nilai),
      ...items.map((it, i) => s.items[i].sel.map(k => labelsOf(it)[k]).join('') || '-')].join(sep));
  }
  lines.push(['KUNCI', '', '', ...(ex.nPGK ? [''] : []), ...(ex.nBS ? [''] : []), ...ex.essayMax.map(() => ''), '', '', '', ...items.map((it, i) => (ex.key[i] || []).map(k => labelsOf(it)[k]).join(''))].join(sep));
  download(`rekap-${(ex.mapel || 'ujian')}-${ex.kelas || ''}.csv`.replace(/\s+/g, '_'), '﻿' + lines.join('\r\n'), 'text/csv');
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function backupAll() {
  const data = { v: 1, exams: await DB.all('exams'), sheets: await DB.all('sheets') };
  download(`cadangan-koreksi-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), 'application/json');
}
async function restoreAll(file) {
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    for (const e of d.exams || []) await DB.put('exams', e);
    for (const s of d.sheets || []) await DB.put('sheets', s);
    alert(`Dipulihkan: ${(d.exams || []).length} ujian, ${(d.sheets || []).length} lembar.`);
    renderHome();
  } catch (e) { alert('File cadangan tidak valid.'); }
}

window.addEventListener('DOMContentLoaded', () => {
  render();
  if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window.self && !window.__INLINE__) {
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
});
