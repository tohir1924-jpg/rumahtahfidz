// Formulir tambah/ubah santri (modal). Validasi ulang dilakukan server; pesan field dari server ditampilkan di bawah field.
import { api, ApiError } from '../api.js';
import { h, field, applyFieldErrors, withBusy, openModal, toast } from '../ui.js';

export const STATUS_LABEL = { active: 'Aktif', inactive: 'Nonaktif', graduated: 'Lulus' };
export const STATUS_BADGE = { active: 'badge-ok', inactive: 'badge-off', graduated: 'badge-info' };

const GENDER = [{ value: 'L', label: 'Laki-laki' }, { value: 'P', label: 'Perempuan' }];
const RELATION = [{ value: '', label: '—' }, { value: 'ayah', label: 'Ayah' }, { value: 'ibu', label: 'Ibu' }, { value: 'wali', label: 'Wali' }];

export const groupOptions = (groups, { includeNone = true } = {}) => [
  ...(includeNone ? [{ value: '', label: 'Tanpa halaqah' }] : []),
  ...groups.map((g) => ({ value: String(g.id), label: `${g.name} (${g.member_count}/${g.capacity})` })),
];

export function openStudentForm({ student, groups, onDone }) {
  const editing = !!student;
  openModal(editing ? 'Ubah santri' : 'Tambah santri', ({ close, requestClose }) => {
    const f = {
      nis: field({ label: 'Nomor induk santri', name: 'nis', required: true, maxlength: 30, value: student?.nis || '' }),
      full_name: field({ label: 'Nama lengkap', name: 'full_name', required: true, maxlength: 100, value: student?.full_name || '' }),
      gender: field({ label: 'Jenis kelamin', name: 'gender', required: true, options: GENDER, value: student?.gender || 'L' }),
      birth_place: field({ label: 'Tempat lahir', name: 'birth_place', maxlength: 80, value: student?.birth_place || '' }),
      birth_date: field({ label: 'Tanggal lahir', name: 'birth_date', type: 'date', value: student?.birth_date || '' }),
      address: field({ label: 'Alamat', name: 'address', maxlength: 255, value: student?.address || '' }),
      guardian_name: field({ label: 'Nama orang tua/wali', name: 'guardian_name', required: true, maxlength: 100, value: student?.guardian_name || '',
        hint: editing ? 'Perubahan data wali berlaku juga untuk saudara yang memakai wali yang sama.' : undefined }),
      guardian_relationship: field({ label: 'Hubungan', name: 'guardian_relationship', options: RELATION, value: student?.guardian_relationship || '' }),
      guardian_phone: field({ label: 'Nomor HP orang tua/wali', name: 'guardian_phone', type: 'tel', maxlength: 20, value: student?.guardian_phone || '' }),
      start_date: field({ label: 'Tanggal mulai belajar', name: 'start_date', type: 'date', value: student?.start_date || '' }),
      group_id: field({ label: 'Kelompok halaqah', name: 'group_id', options: groupOptions(groups), value: student?.group_id ? String(student.group_id) : '' }),
      status: editing ? field({ label: 'Status', name: 'status', options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })), value: student.status,
        hint: 'Santri nonaktif/lulus otomatis keluar dari halaqah; riwayat tetap tersimpan.' }) : null,
      notes: field({ label: 'Catatan khusus', name: 'notes', type: 'textarea', maxlength: 1000, value: student?.notes || '' }),
    };
    const present = Object.entries(f).filter(([, v]) => v);
    // Penanda data sensitif: jangan dibagikan ke luar yayasan.
    for (const k of ['birth_date', 'address', 'guardian_phone', 'notes']) {
      f[k].el.querySelector('label')?.append(h('span', { class: 'sensitive-tag' }, 'Sensitif'));
    }
    const section = (title, keys) => h('fieldset', { class: 'form-section' },
      h('legend', {}, title), keys.map((k) => f[k]?.el).filter(Boolean));
    const formError = h('div', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, editing ? 'Simpan perubahan' : 'Tambah santri');
    const form = h('form', { class: 'form', novalidate: true },
      section('Biodata santri', ['nis', 'full_name', 'gender', 'birth_place', 'birth_date', 'address']),
      section('Orang tua/wali', ['guardian_name', 'guardian_relationship', 'guardian_phone']),
      section('Penempatan', ['start_date', 'group_id', 'status', 'notes']),
      formError,
      h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: requestClose }, 'Batal'), submit));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      formError.textContent = '';
      const body = Object.fromEntries(present.map(([k, v]) => [k, v.input.value]));
      body.group_id = body.group_id === '' ? null : Number(body.group_id);
      if (!editing) delete body.status;
      await withBusy(submit, async () => {
        try {
          if (editing) await api('PATCH', `/students/${student.id}`, body);
          else await api('POST', '/students', body);
          toast(editing ? 'Data santri disimpan' : 'Santri berhasil ditambahkan', 'success');
          close();
          onDone();
        } catch (err) {
          const matched = err instanceof ApiError && applyFieldErrors(Object.fromEntries(present), err.details);
          if (!matched) formError.textContent = err.message;
        }
      });
    });
    return form;
  });
}
