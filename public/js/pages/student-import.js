// Impor santri dari CSV: berkas diurai di browser, dicek server (dry-run), dan baru disimpan bila SEMUA baris valid.
import { api, ApiError, saveBlob } from '../api.js';
import { h, icon, openModal, toast, withBusy } from '../ui.js';
import { parseCsv, rowsToRecords, templateCsv } from '../csv.js';

const MAX_ROWS = 200;
const MAX_FILE_BYTES = 400 * 1024;
const FIELD_LABEL = {
  nis: 'NIS', full_name: 'Nama', gender: 'Jenis kelamin', birth_place: 'Tempat lahir', birth_date: 'Tanggal lahir', address: 'Alamat',
  guardian_name: 'Nama wali', guardian_phone: 'HP wali', guardian_relationship: 'Hubungan wali', start_date: 'Tanggal mulai', group_name: 'Halaqah', notes: 'Catatan',
};

export function openImport({ onDone }) {
  openModal('Impor santri dari CSV', ({ close }) => {
    let records = null;
    const result = h('div', { class: 'mt' });
    const commit = h('button', { class: 'btn btn-primary', type: 'button', disabled: true }, 'Impor santri');
    const fileInput = h('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'Pilih berkas CSV' });

    const showError = (msg) => { result.replaceChildren(h('div', { class: 'form-error', role: 'alert' }, msg)); commit.disabled = true; records = null; };

    function showResult(r) {
      const nodes = [h('p', {}, `${r.total} baris dibaca: `, h('b', {}, `${r.valid} valid`), `, ${r.errors.length} masalah.`)];
      if (r.errors.length) {
        const shown = r.errors.slice(0, 50);
        nodes.push(
          h('p', { class: 'muted' }, 'Perbaiki berkas lalu pilih ulang. Tidak ada data yang disimpan selama masih ada masalah.'),
          h('div', { class: 'table-wrap mt' }, h('table', { class: 'issue-table' },
            h('thead', {}, h('tr', {}, ['Baris', 'Kolom', 'Masalah'].map((t) => h('th', {}, t)))),
            h('tbody', {}, shown.map((e) => h('tr', {}, h('td', {}, String(e.row + 1)), h('td', {}, FIELD_LABEL[e.field] || e.field || '—'), h('td', {}, e.message)))))),
          r.errors.length > shown.length ? h('p', { class: 'muted' }, `…dan ${r.errors.length - shown.length} masalah lainnya.`) : null);
      } else {
        nodes.push(h('p', { class: 'muted' }, `Semua baris valid. Klik "Impor ${r.valid} santri" untuk menyimpan.`));
      }
      result.replaceChildren(...nodes);
      commit.textContent = `Impor ${r.valid} santri`;
      commit.disabled = r.errors.length > 0 || r.valid === 0;
    }

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      records = null; commit.disabled = true;
      if (!file) return result.replaceChildren();
      if (file.size > MAX_FILE_BYTES) return showError('Berkas terlalu besar (maksimal 400 KB).');
      let parsed;
      try { parsed = rowsToRecords(parseCsv(await file.text())); } catch { return showError('Berkas tidak dapat dibaca.'); }
      if (parsed.error) return showError(parsed.error);
      if (!parsed.records.length) return showError('Berkas tidak memiliki baris data.');
      if (parsed.records.length > MAX_ROWS) return showError(`Maksimal ${MAX_ROWS} baris per impor (berkas ini ${parsed.records.length} baris). Bagi menjadi beberapa berkas.`);
      result.replaceChildren(h('p', { class: 'muted' }, 'Memeriksa berkas…'));
      try {
        const r = await api('POST', '/students/import', { rows: parsed.records, dry_run: true });
        records = parsed.records;
        showResult(r);
      } catch (err) { showError(err.message); }
    });

    commit.addEventListener('click', () => withBusy(commit, async () => {
      try {
        const r = await api('POST', '/students/import', { rows: records, dry_run: false });
        if (r.committed) { toast(`${r.valid} santri berhasil diimpor`, 'success'); close(); onDone(); }
        else showResult(r);
      } catch (err) {
        if (err instanceof ApiError) showError(err.message); else throw err;
      }
    }));

    return h('div', {},
      h('p', { class: 'muted' }, `Format CSV (dari Excel: Simpan sebagai CSV). Maksimal ${MAX_ROWS} baris. Kolom wajib: nis, nama_lengkap, jenis_kelamin, nama_wali. Tanggal: YYYY-MM-DD atau DD/MM/YYYY. Kolom "halaqah" diisi nama halaqah yang sudah ada.`),
      h('div', { class: 'page-actions mt' },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => saveBlob(new Blob([templateCsv()], { type: 'text/csv;charset=utf-8' }), 'templat-impor-santri.csv') }, icon('download', 16), 'Unduh templat')),
      h('div', { class: 'file-drop mt' }, fileInput),
      result,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Tutup'), commit));
  });
}
