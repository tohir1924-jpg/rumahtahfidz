// Kelompok halaqah: daftar + detail ('#/groups/:id') dengan anggota, kapasitas, dan jadwal.
// Admin dapat membuat/ubah/hapus halaqah serta menambah/mengeluarkan santri. Ustaz hanya membaca halaqah miliknya.
import { api, ApiError } from '../api.js';
import { can } from '../store.js';
import { h, icon, badge, debounce, latest, mount, pager, skeletonRows, emptyState, errorState, field, applyFieldErrors, withBusy, openModal, confirmDialog, toast } from '../ui.js';
import { fmtDate } from '../format.js';

const PAGE_SIZE = 15;
const DAYS = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Ahad'];

const progress = (n, cap) => h('div', { class: `progress${n >= cap ? ' full' : ''}`, role: 'img', 'aria-label': `${n} dari ${cap} anggota` },
  h('span', { style: { width: `${Math.min(100, (n / cap) * 100)}%` } }));

async function openGroupForm({ group, onDone }) {
  let teachers = [];
  try { teachers = (await api('GET', '/teachers/options')).items; } catch (e) { return toast(e.message, 'error'); }
  if (!teachers.length) return toast('Belum ada pengajar aktif. Tambahkan pengajar terlebih dahulu di menu Pengajar.', 'error');
  openModal(group ? 'Ubah halaqah' : 'Tambah halaqah', ({ close }) => {
    const f = {
      name: field({ label: 'Nama kelompok', name: 'name', required: true, maxlength: 80, value: group?.name || '' }),
      teacher_id: field({ label: 'Ustaz/Ustazah pembimbing', name: 'teacher_id', required: true, value: group ? String(group.teacher_id) : '',
        options: [...(group ? [] : [{ value: '', label: 'Pilih pengajar…' }]), ...teachers.map((t) => ({ value: String(t.id), label: t.full_name }))],
        hint: group ? 'Jadwal yang diampu pengajar lama ikut berpindah ke pengajar baru.' : undefined }),
      capacity: field({ label: 'Kapasitas (jumlah santri)', name: 'capacity', type: 'number', required: true, value: String(group?.capacity ?? 15) }),
      description: field({ label: 'Keterangan', name: 'description', maxlength: 255, value: group?.description || '' }),
    };
    const active = h('input', { type: 'checkbox', checked: group ? !!group.is_active : true });
    const formError = h('div', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, group ? 'Simpan perubahan' : 'Tambah halaqah');
    const form = h('form', { class: 'form', novalidate: true },
      Object.values(f).map((x) => x.el), h('label', { class: 'check' }, active, 'Halaqah aktif'), formError,
      h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'), submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      formError.textContent = '';
      const body = {
        name: f.name.input.value,
        teacher_id: f.teacher_id.input.value === '' ? null : Number(f.teacher_id.input.value),
        capacity: f.capacity.input.value === '' ? null : Number(f.capacity.input.value),
        description: f.description.input.value,
        is_active: active.checked,
      };
      await withBusy(submit, async () => {
        try {
          if (group) await api('PATCH', `/groups/${group.id}`, body); else await api('POST', '/groups', body);
          toast(group ? 'Halaqah disimpan' : 'Halaqah ditambahkan', 'success');
          close(); onDone();
        } catch (err) {
          if (!(err instanceof ApiError) || !applyFieldErrors(f, err.details)) formError.textContent = err.message;
        }
      });
    });
    return form;
  });
}

function openAddMember({ group, onDone }) {
  openModal(`Tambah santri ke ${group.name}`, ({ close }) => {
    const list = h('ul', { class: 'pick-list' });
    const guard = latest();
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Cari nama atau NIS santri aktif', 'aria-label': 'Cari santri', maxlength: 50 });
    const note = h('p', { class: 'muted mt' });

    async function add(s, btn) {
      await withBusy(btn, async () => {
        try {
          await api('POST', `/groups/${group.id}/members`, { student_id: s.id });
          toast(`${s.full_name} ditambahkan`, 'success');
          close(); onDone();
        } catch (e) { toast(e.message, 'error'); }
      });
    }
    async function load() {
      const n = guard.next();
      list.replaceChildren(h('li', {}, 'Memuat…'));
      try {
        const qs = new URLSearchParams({ status: 'active', page_size: 20 });
        if (search.value.trim()) qs.set('search', search.value.trim());
        const data = await api('GET', `/students?${qs}`);
        if (!guard.isCurrent(n)) return;
        const candidates = data.items.filter((s) => s.group_id !== group.id);
        note.textContent = group.member_count >= group.capacity ? 'Halaqah ini sudah penuh. Naikkan kapasitas atau keluarkan santri terlebih dahulu.' : '';
        mount(list, candidates.length ? candidates.map((s) => {
          const btn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: group.member_count >= group.capacity }, s.group_name ? 'Pindahkan' : 'Tambah');
          btn.addEventListener('click', () => add(s, btn));
          return h('li', {}, h('div', {}, h('div', { class: 'strong' }, s.full_name), h('div', { class: 'cell-sub' }, `NIS ${s.nis}${s.group_name ? ` · saat ini di ${s.group_name}` : ''}`)), btn);
        }) : h('li', {}, 'Tidak ada santri yang cocok.'));
      } catch (e) { if (guard.isCurrent(n)) list.replaceChildren(h('li', {}, e.message)); }
    }
    search.addEventListener('input', debounce(load));
    load();
    return h('div', {}, search, note, list, h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Tutup')));
  });
}

async function renderDetail(view, { param, navigate }) {
  const holder = h('div', {}, skeletonRows(4));
  view.append(holder);
  const canWrite = can('groups:write');

  async function load() {
    holder.replaceChildren(skeletonRows(4));
    let g; let schedules = [];
    try {
      g = await api('GET', `/groups/${param}`);
      try { schedules = (await api('GET', `/schedules?group_id=${g.id}`)).items; } catch { /* jadwal opsional */ }
    } catch (e) {
      holder.replaceChildren(e instanceof ApiError && e.status === 404
        ? errorState('Halaqah tidak ditemukan atau Anda tidak memiliki akses.', () => navigate('/groups')) : errorState(e.message, load));
      return;
    }
    async function removeMember(m) {
      const ok = await confirmDialog({ title: 'Keluarkan santri?', message: `${m.full_name} akan dikeluarkan dari ${g.name}. Riwayat penempatan tetap tersimpan.`, confirmText: 'Keluarkan', danger: true });
      if (!ok) return;
      try { await api('DELETE', `/groups/${g.id}/members/${m.student_id}`); toast('Santri dikeluarkan', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
    }
    async function removeGroup() {
      const ok = await confirmDialog({ title: 'Hapus halaqah?', message: `${g.name} dan jadwalnya akan dihapus. Halaqah yang masih memiliki santri tidak dapat dihapus.`, confirmText: 'Hapus halaqah', danger: true });
      if (!ok) return;
      try { await api('DELETE', `/groups/${g.id}`); toast('Halaqah dihapus', 'success'); navigate('/groups'); } catch (e) { toast(e.message, 'error'); }
    }

    holder.replaceChildren(
      h('a', { class: 'back-link', href: '#/groups' }, icon('chevronLeft', 16), 'Daftar halaqah'),
      h('div', { class: 'page-head' },
        h('div', {},
          h('div', { class: 'title-row' }, h('h1', {}, g.name), badge(g.is_active ? 'Aktif' : 'Nonaktif', g.is_active ? 'badge-ok' : 'badge-off')),
          h('p', { class: 'muted' }, `Pembimbing: ${g.teacher_name}${g.description ? ` · ${g.description}` : ''}`)),
        canWrite ? h('div', { class: 'page-actions' },
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => openAddMember({ group: g, onDone: load }) }, icon('plus', 16), 'Tambah santri'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openGroupForm({ group: g, onDone: load }) }, 'Ubah'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: removeGroup }, 'Hapus')) : null),
      h('div', { class: 'detail-grid' },
        h('section', { class: 'card span-2' },
          h('div', { class: 'card-title' }, h('h2', {}, 'Anggota'), h('span', { class: 'muted' }, `${g.member_count}/${g.capacity}`)),
          progress(g.member_count, g.capacity),
          g.members.length
            ? h('div', { class: 'table-wrap mt' }, h('table', { class: 'rtable' },
              h('thead', {}, h('tr', {}, ['Santri', 'Jenis kelamin', 'Sejak', canWrite ? 'Aksi' : null].map((t) => (t ? h('th', {}, t) : null)))),
              h('tbody', {}, g.members.map((m) => h('tr', {},
                h('td', { class: 'cell-main' }, h('a', { class: 'link', href: `#/students/${m.student_id}` }, m.full_name), h('div', { class: 'cell-sub' }, `NIS ${m.nis}`)),
                h('td', { 'data-label': 'Jenis kelamin' }, m.gender === 'L' ? 'Laki-laki' : 'Perempuan'),
                h('td', { 'data-label': 'Sejak' }, fmtDate(m.since)),
                canWrite ? h('td', { class: 'cell-actions' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => removeMember(m) }, 'Keluarkan')) : null)))))
            : emptyState('Belum ada anggota', canWrite ? 'Klik "Tambah santri" untuk mengisi halaqah ini.' : 'Halaqah ini belum memiliki santri.', 'users')),
        h('section', { class: 'card span-2' },
          h('div', { class: 'card-title' }, h('h2', {}, 'Jadwal'), h('a', { class: 'link', href: '#/schedules' }, 'Kelola jadwal')),
          schedules.length
            ? h('div', {}, schedules.map((s) => h('div', { class: 'sched' },
              h('span', { class: 'time' }, `${s.start_time}–${s.end_time}`), h('span', { class: 'grow' }, `${DAYS[s.day_of_week]}${s.subject ? ` · ${s.subject}` : ''}`), h('span', { class: 'muted' }, s.teacher_name))))
            : h('p', { class: 'muted' }, 'Belum ada jadwal untuk halaqah ini.'))));
  }
  await load();
}

export async function render(view, ctx) {
  if (ctx.param) return renderDetail(view, ctx);
  const canWrite = can('groups:write');
  const q = { page: 1, search: '' };
  const results = h('div', {});
  const guard = latest();
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Cari nama halaqah', 'aria-label': 'Cari halaqah', maxlength: 50 });

  view.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Halaqah'), h('p', { class: 'muted' }, canWrite ? 'Kelompok belajar dan pembimbingnya.' : 'Halaqah yang Anda bimbing.')),
      canWrite ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openGroupForm({ onDone: load }) }, icon('plus', 18), 'Tambah halaqah') : null),
    h('div', { class: 'toolbar' }, search), results);

  function table(data) {
    const rows = data.items.map((g) => h('tr', {},
      h('td', { class: 'cell-main' }, h('a', { class: 'link', href: `#/groups/${g.id}` }, g.name), g.description ? h('div', { class: 'cell-sub' }, g.description) : null),
      h('td', { 'data-label': 'Pembimbing' }, g.teacher_name),
      h('td', { 'data-label': 'Anggota' }, h('div', {}, `${g.member_count}/${g.capacity}`, progress(g.member_count, g.capacity))),
      h('td', { 'data-label': 'Status' }, badge(g.is_active ? 'Aktif' : 'Nonaktif', g.is_active ? 'badge-ok' : 'badge-off')),
      h('td', { class: 'cell-actions' }, h('a', { class: 'btn btn-secondary btn-sm', href: `#/groups/${g.id}` }, 'Buka'))));
    return h('div', {},
      h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
        h('thead', {}, h('tr', {}, ['Halaqah', 'Pembimbing', 'Anggota', 'Status', 'Aksi'].map((t) => h('th', {}, t)))), h('tbody', {}, rows))),
      pager(data, 'halaqah', (p) => { q.page = p; load(); }));
  }

  async function load() {
    const n = guard.next();
    results.replaceChildren(skeletonRows(4));
    try {
      const qs = new URLSearchParams({ page: q.page, page_size: PAGE_SIZE });
      if (q.search) qs.set('search', q.search);
      const data = await api('GET', `/groups?${qs}`);
      if (!guard.isCurrent(n)) return;
      if (!data.items.length && data.page > 1) { q.page = 1; return load(); }
      results.replaceChildren(data.items.length ? table(data)
        : emptyState('Tidak ada halaqah', q.search ? 'Tidak ada yang cocok dengan pencarian Anda.' : (canWrite ? 'Belum ada halaqah. Buat halaqah pertama setelah menambahkan pengajar.' : 'Anda belum membimbing halaqah mana pun.'), 'book'));
    } catch (e) { if (guard.isCurrent(n)) results.replaceChildren(errorState(e.message, load)); }
  }
  search.addEventListener('input', debounce(() => { q.search = search.value.trim(); q.page = 1; load(); }));
  await load();
}
