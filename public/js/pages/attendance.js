// Absensi: catat per halaqah + tanggal + sesi jadwal, "Hadir Semua", koreksi beralasan, dan riwayat sesi.
// Semua data dari /api/attendance; server memvalidasi ulang (anggota halaqah, tanggal, duplikat, alasan koreksi).
import { api, ApiError } from '../api.js';
import { can } from '../store.js';
import { h, icon, mount, latest, skeletonRows, emptyState, errorState, openModal, confirmDialog, toast, withBusy, pager, setUnsavedGuard, confirmUnsavedLeave } from '../ui.js';
import { fmtDate, todayJakarta, STATUS_LABEL, matchesSearch } from '../format.js';

export const STATUS_ORDER = ['hadir', 'izin', 'sakit', 'alpa', 'terlambat'];
const SHORT = { hadir: 'Hadir', izin: 'Izin', sakit: 'Sakit', alpa: 'Alpa', terlambat: 'Telat' };
const DAYS = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Ahad'];

function askReason(count) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    openModal('Alasan koreksi', ({ close }) => {
      const input = h('input', { class: 'input', name: 'reason', maxlength: 255, placeholder: 'mis. Orang tua mengirim surat izin', 'aria-label': 'Alasan koreksi' });
      const err = h('div', { class: 'form-error', role: 'alert' });
      const form = h('form', { class: 'form', novalidate: true },
        h('p', {}, `${count} catatan yang sudah tersimpan akan diubah. Perubahan dicatat di log audit beserta alasannya.`),
        h('label', { class: 'field' }, h('span', { class: 'label' }, 'Alasan koreksi ', h('span', { class: 'req' }, '*')), input), err,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => { finish(null); close(); } }, 'Batal'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, 'Simpan koreksi')));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = input.value.trim();
        if (v.length < 3) { err.textContent = 'Alasan wajib diisi (minimal 3 karakter)'; return; }
        finish(v); close();
      });
      setTimeout(() => input.focus(), 0);
      return form;
    });
    // Menutup dialog lewat Esc/X dianggap batal
    const watch = setInterval(() => { if (!document.querySelector('dialog[open]')) { clearInterval(watch); finish(null); } }, 200);
  });
}

export async function render(view) {
  const canWrite = can('attendance:write');
  const today = todayJakarta();
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const q = {
    tab: 'catat',
    groupId: /^\d+$/.test(params.get('group_id') || '') ? params.get('group_id') : '',
    date: /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : today,
    scheduleId: '',
  };
  let groups = [];
  let sheet = null;
  let choices = new Map(); // student_id -> { status, note }
  let loaded = new Map(); // keadaan tersimpan di server
  let topic = ''; let notes = '';
  let loadedTopic = ''; let loadedNotes = '';
  const guard = latest();
  const body = h('div', {});
  setUnsavedGuard(() => dirtyCount() > 0);
  const tabs = h('div', { class: 'chips', role: 'group', 'aria-label': 'Tampilan' });

  view.append(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Absensi'), h('p', { class: 'muted' }, 'Catat kehadiran santri per halaqah dan sesi.'))),
    tabs, body);

  const drawTabs = () => mount(tabs, [['catat', 'Catat absensi'], ['riwayat', 'Riwayat sesi']].map(([k, label]) => {
    const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(q.tab === k), onclick: async () => { if (q.tab !== k && !(await confirmUnsavedLeave())) return; q.tab = k; drawTabs(); show(); } }, label);
    return b;
  }));

  function counts() {
    const c = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]));
    let set = 0;
    for (const s of sheet.students) { const v = choices.get(s.id); if (v?.status) { c[v.status] += 1; set += 1; } }
    return { c, set, unset: sheet.students.length - set };
  }

  const dirtyCount = () => {
    if (!sheet) return 0;
    let n = (topic !== loadedTopic || notes !== loadedNotes) ? 1 : 0;
    for (const s of sheet.students) {
      const a = choices.get(s.id); const b = loaded.get(s.id);
      if ((a?.status || null) !== (b?.status || null) || ((a?.note || '') !== (b?.note || '') && a?.status)) n += 1;
    }
    return n;
  };

  async function save() {
    const unset = counts().unset;
    const rows = sheet.students.filter((s) => choices.get(s.id)?.status);
    const changedExisting = rows.filter((s) => loaded.get(s.id)?.status && (loaded.get(s.id).status !== choices.get(s.id).status || (loaded.get(s.id).note || '') !== (choices.get(s.id).note || ''))).length;
    if (!rows.length) return toast('Pilih status untuk minimal satu santri.', 'error');
    if (unset > 0 && !(await confirmDialog({ title: 'Simpan sebagian?', message: `${unset} santri belum diisi. Anda dapat melengkapinya nanti.`, confirmText: 'Simpan' }))) return;
    let reason = null;
    if (changedExisting) { reason = await askReason(changedExisting); if (!reason) return; }
    const payload = {
      group_id: Number(q.groupId), date: q.date, schedule_id: q.scheduleId ? Number(q.scheduleId) : null, topic, notes,
      ...(reason ? { reason } : {}),
      records: rows.map((s) => ({ student_id: s.id, status: choices.get(s.id).status, note: choices.get(s.id).note || '' })),
    };
    try {
      const r = await api('PUT', '/attendance/sheet', payload);
      toast(r.corrected ? `Absensi disimpan (${r.corrected} koreksi tercatat)` : 'Absensi disimpan', 'success');
      await loadSheet();
    } catch (err) {
      const d = err instanceof ApiError ? err.details : null;
      toast(d?.reason || err.message, 'error');
    }
  }

  function drawSheet(host) {
    const readOnly = !canWrite || sheet.future;
    const rowRefs = new Map();
    const pills = {};
    const unsetEl = h('b', { 'data-unset': '' }, '0');
    const barText = h('span', { class: 'muted' }, '');
    const saveBtn = h('button', { class: 'btn btn-primary', type: 'button', disabled: true, onclick: (e) => withBusy(e.currentTarget, save) }, 'Simpan absensi');

    // Pembaruan di tempat (tanpa membangun ulang lembar) agar fokus dan teks yang sedang diketik tidak hilang.
    function sync() {
      const { c, set, unset } = counts();
      for (const st of sheet.students) {
        const ref = rowRefs.get(st.id); const cur = choices.get(st.id);
        ref.row.classList.toggle('is-set', !!cur?.status);
        for (const b of ref.btns) b.setAttribute('aria-pressed', String(cur?.status === b.dataset.status));
      }
      for (const st of STATUS_ORDER) pills[st].textContent = String(c[st]);
      unsetEl.textContent = String(unset);
      const dirty = dirtyCount();
      barText.textContent = dirty ? `${dirty} perubahan belum disimpan` : 'Tidak ada perubahan';
      saveBtn.disabled = readOnly || set === 0 || dirty === 0;
      setUnsavedGuard(() => dirtyCount() > 0); // daftar ulang setelah guard sempat dibersihkan konfirmasi
    }

    const list = h('ul', { class: 'att-list' }, sheet.students.map((s) => {
      const cur = choices.get(s.id) || { status: null, note: '' };
      const row = h('li', { class: 'att-row', 'data-student': String(s.id) });
      const note = h('input', { class: 'input', maxlength: 255, placeholder: 'Catatan (opsional)', 'aria-label': `Catatan untuk ${s.full_name}`, value: cur.note || '', disabled: readOnly });
      // Kolom catatan tersembunyi; dibuka lewat tombol aksi. Catatan terisi tetap
      // terlihat sebagai pratinjau + tombol "Ubah catatan" agar tidak hilang dari pandangan.
      const noteWrap = h('div', { class: 'att-note', hidden: true }, note);
      const notePreview = h('p', { class: 'att-note-preview' });
      const noteBtn = h('button', { class: 'btn btn-ghost btn-sm att-note-btn', type: 'button', 'aria-expanded': 'false' });
      let noteOpen = false;
      const refreshNote = () => {
        const has = note.value.trim().length > 0;
        noteBtn.textContent = noteOpen ? 'Sembunyikan catatan' : has ? (readOnly ? 'Lihat catatan' : 'Ubah catatan') : 'Tambah catatan';
        noteBtn.hidden = readOnly && !has;
        notePreview.hidden = noteOpen || !has;
        notePreview.textContent = has ? `Catatan: ${note.value}` : '';
      };
      noteBtn.addEventListener('click', () => {
        noteOpen = !noteOpen;
        noteWrap.hidden = !noteOpen;
        noteBtn.setAttribute('aria-expanded', String(noteOpen));
        refreshNote();
        if (noteOpen) note.focus();
      });
      note.addEventListener('input', () => { choices.set(s.id, { status: choices.get(s.id)?.status || null, note: note.value }); refreshNote(); sync(); });
      const btns = STATUS_ORDER.map((st) => h('button', {
        class: `stbtn s-${st}`, type: 'button', 'data-status': st, 'aria-pressed': 'false', disabled: readOnly,
        onclick: () => { const now = choices.get(s.id); choices.set(s.id, { status: now?.status === st ? null : st, note: note.value }); sync(); },
      }, SHORT[st]));
      rowRefs.set(s.id, { row, btns });
      refreshNote();
      row.append(
        h('div', { class: 'att-head' },
          h('div', { class: 'who' }, h('b', {}, s.full_name), h('span', { class: 'muted' }, `NIS ${s.nis}`)),
          noteBtn),
        h('div', { class: 'stbtns', role: 'group', 'aria-label': `Status ${s.full_name}` }, btns),
        notePreview, noteWrap);
      return row;
    }));

    const summary = h('div', { class: 'att-summary', 'aria-live': 'polite' },
      STATUS_ORDER.map((st) => { pills[st] = h('b', {}, '0'); return h('span', { class: 'pill' }, SHORT[st], pills[st]); }),
      h('span', { class: 'pill' }, 'Belum diisi', unsetEl));

    const allBtn = h('button', { class: 'btn btn-secondary', type: 'button', disabled: readOnly,
      onclick: () => { for (const st of sheet.students) choices.set(st.id, { status: 'hadir', note: choices.get(st.id)?.note || '' }); sync(); } },
      icon('check', 18), 'Hadir Semua');
    const topicIn = h('input', { class: 'input', maxlength: 150, placeholder: 'Materi sesi (opsional)', 'aria-label': 'Materi sesi', value: topic, disabled: readOnly });
    topicIn.addEventListener('input', () => { topic = topicIn.value; });
    const notesIn = h('input', { class: 'input', maxlength: 500, placeholder: 'Catatan sesi (opsional)', 'aria-label': 'Catatan sesi', value: notes, disabled: readOnly });
    notesIn.addEventListener('input', () => { notes = notesIn.value; });

    // Pencarian nama/NIS di lembar absensi (halaqah besar): menyembunyikan
    // baris yang tidak cocok tanpa mengubah pilihan yang sudah dibuat.
    const searchCount = h('span', { class: 'muted', 'aria-live': 'polite' });
    const searchIn = h('input', { class: 'input', type: 'search', placeholder: 'Cari nama atau NIS santri…', 'aria-label': 'Cari nama atau NIS santri' });
    searchIn.addEventListener('input', () => {
      let shown = 0;
      for (const st of sheet.students) {
        const match = matchesSearch(searchIn.value, st.full_name, st.nis);
        rowRefs.get(st.id).row.hidden = !match;
        if (match) shown += 1;
      }
      searchCount.textContent = searchIn.value.trim() ? `${shown} dari ${sheet.students.length} santri` : '';
    });

    mount(host,
      sheet.session ? h('div', { class: 'notice' }, 'Absensi sesi ini sudah tersimpan. Mengubah status yang sudah tersimpan dicatat sebagai koreksi beserta alasannya.') : null,
      sheet.future ? h('div', { class: 'notice warn' }, 'Tanggal ini belum tiba, absensi belum dapat dicatat.') : null,
      !canWrite ? h('div', { class: 'notice' }, 'Anda hanya dapat melihat absensi.') : null,
      h('div', { class: 'card' },
        h('div', { class: 'card-title' }, h('h2', {}, sheet.group.name), allBtn),
        summary,
        h('div', { class: 'att-search' }, searchIn, searchCount),
        list,
        h('div', { class: 'att-controls mt' }, topicIn, notesIn)),
      readOnly ? null : h('div', { class: 'savebar' }, barText, saveBtn));
    sync();
  }

  let sheetHost;

  async function loadSheet() {
    const n = guard.next();
    mount(sheetHost, skeletonRows(4));
    try {
      const qs = new URLSearchParams({ group_id: q.groupId, date: q.date });
      if (q.scheduleId) qs.set('schedule_id', q.scheduleId);
      const data = await api('GET', `/attendance/sheet?${qs}`);
      if (!guard.isCurrent(n)) return;
      sheet = data;
      choices = new Map(); loaded = new Map();
      for (const s of data.students) { if (s.status) { choices.set(s.id, { status: s.status, note: s.note || '' }); loaded.set(s.id, { status: s.status, note: s.note || '' }); } }
      topic = data.session?.topic || ''; notes = data.session?.notes || '';
      loadedTopic = topic; loadedNotes = notes;
      if (data.needs_schedule) {
        mount(sheetHost, emptyState('Pilih sesi jadwal', `Halaqah ini berjadwal pada hari ${DAYS[data.weekday]}. Pilih sesi di atas untuk mulai mencatat.`, 'calendar'));
      } else if (!data.students.length) {
        mount(sheetHost, emptyState('Belum ada santri', 'Tidak ada santri yang menjadi anggota halaqah ini pada tanggal tersebut.', 'users'));
      } else drawSheet(sheetHost);
      // pilih otomatis bila hanya ada satu sesi pada hari itu
      if (data.needs_schedule && data.schedules.length === 1 && !q.scheduleId) { q.scheduleId = String(data.schedules[0].id); drawControls(); await loadSheet(); }
    } catch (e) { if (guard.isCurrent(n)) mount(sheetHost, errorState(e.message, loadSheet)); }
  }

  const controls = h('div', { class: 'card' });
  function drawControls() {
    const gSel = h('select', { class: 'input', 'aria-label': 'Halaqah' }, h('option', { value: '' }, 'Pilih halaqah…'), groups.map((g) => h('option', { value: String(g.id) }, g.name)));
    gSel.value = q.groupId;
    gSel.addEventListener('change', async () => { if (!(await confirmUnsavedLeave())) { gSel.value = q.groupId; return; } q.groupId = gSel.value; q.scheduleId = ''; drawControls(); go(); });
    const dIn = h('input', { class: 'input', type: 'date', max: today, value: q.date, 'aria-label': 'Tanggal' });
    dIn.addEventListener('change', async () => { if (!dIn.value) return; if (!(await confirmUnsavedLeave())) { dIn.value = q.date; return; } q.date = dIn.value; q.scheduleId = ''; drawControls(); go(); });
    const sch = sheet && String(sheet.group.id) === q.groupId && sheet.date === q.date ? sheet.schedules : [];
    const sSel = h('select', { class: 'input', 'aria-label': 'Sesi jadwal', disabled: !sch.length }, h('option', { value: '' }, sch.length ? 'Pilih sesi…' : 'Sesi umum'),
      sch.map((s) => h('option', { value: String(s.id) }, `${s.start_time}–${s.end_time}${s.subject ? ` · ${s.subject}` : ''}`)));
    sSel.value = q.scheduleId;
    sSel.addEventListener('change', async () => { if (!(await confirmUnsavedLeave())) { sSel.value = q.scheduleId; return; } q.scheduleId = sSel.value; go(); });
    mount(controls,
      h('div', { class: 'att-controls' },
        h('label', {}, 'Halaqah', gSel), h('label', {}, 'Tanggal', dIn), h('label', {}, 'Sesi', sSel)),
      q.date !== today ? h('div', { class: 'mt' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => { if (!(await confirmUnsavedLeave())) return; q.date = today; q.scheduleId = ''; drawControls(); go(); } }, 'Kembali ke hari ini')) : null);
  }

  async function go() {
    if (!q.groupId) { mount(sheetHost, emptyState('Pilih halaqah', 'Pilih halaqah dan tanggal untuk mulai mencatat absensi.', 'clipboard')); return; }
    await loadSheet();
    drawControls();
  }

  // ---------- Riwayat sesi ----------
  async function showHistory(page = 1) {
    const host = h('div', {}); mount(body, host); mount(host, skeletonRows(4));
    try {
      const data = await api('GET', `/attendance/sessions?page=${page}&page_size=15`);
      if (!data.items.length) return mount(host, emptyState('Belum ada sesi', 'Belum ada absensi yang tercatat.', 'clipboard'));
      mount(host, h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
        h('thead', {}, h('tr', {}, ['Tanggal', 'Halaqah', 'Hadir', 'Izin', 'Sakit', 'Alpa', 'Telat', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, data.items.map((s) => h('tr', {},
          h('td', { class: 'cell-main' }, h('div', { class: 'strong' }, fmtDate(s.session_date)), h('div', { class: 'cell-sub' }, s.start_time ? `${s.start_time}–${s.end_time}` : 'Sesi umum')),
          h('td', { 'data-label': 'Halaqah' }, s.group_name, s.teacher_name ? h('div', { class: 'cell-sub' }, s.teacher_name) : null),
          ...['hadir', 'izin', 'sakit', 'alpa', 'terlambat'].map((k) => h('td', { 'data-label': STATUS_LABEL[k] }, String(s[k] || 0))),
          h('td', { class: 'cell-actions' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button',
            onclick: async () => { if (!(await confirmUnsavedLeave())) return; q.tab = 'catat'; q.groupId = String(s.group_id); q.date = s.session_date; q.scheduleId = s.schedule_id ? String(s.schedule_id) : ''; drawTabs(); show(); } }, 'Buka'))))))),
      pager(data, 'sesi', showHistory));
    } catch (e) { mount(host, errorState(e.message, () => showHistory(page))); }
  }

  function show() {
    if (q.tab === 'riwayat') return showHistory();
    sheetHost = h('div', { class: 'mt' });
    mount(body, controls, sheetHost);
    drawControls();
    return go();
  }

  drawTabs();
  try {
    groups = (await api('GET', '/groups?page_size=100')).items.filter((g) => g.is_active);
    if (groups.length === 1) q.groupId = String(groups[0].id);
  } catch (e) { return mount(body, errorState(e.message, () => render(view))); }
  if (!groups.length) { mount(body, emptyState('Belum ada halaqah', 'Belum ada halaqah aktif yang dapat diabsen.', 'book')); return; }
  await show();
}

