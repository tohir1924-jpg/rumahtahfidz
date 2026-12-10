
# Rencana Pembatasan Role Aplikasi Rumah Tahfidz

## 1. Analisis Role dan Hak Akses

### 1.1 Role yang Tersedia
- **super_admin**: Super Admin
- **admin**: Admin Rumah Tahfiz  
- **teacher**: Ustaz/Ustazah (Pengajar)
- **guardian**: Orang Tua/Wali

### 1.2 Hierarki dan Ruang Lingkup
```
super_admin (tingkat tertinggi)
    ↓
admin (tingkat institusi)
    ↓
teacher (tingkat halaqah)
    ↓
guardian (tingkat santri individual)
```

## 2. Pembatasan Menu dan Fitur Berdasarkan Role

### 2.1 super_admin
- **Dashboard**: Laporan lengkap institusi
- **Pengguna**: CRUD semua pengguna (termasuk role assignment)
- **Pengaturan**: Konfigurasi sistem, app settings
- **Master Data**: 
  - Semua data master (santri, pengajar, halaqah, jadwal)
  - Import/Export data
- **Laporan**: Semua jenis laporan
- **Audit**: Log aktivitas sistem
- **Manajemen Database**: Backup, restore, migrasi

### 2.2 admin
- **Dashboard**: Laporan operasional institusi
- **Pengguna**: CRUD pengguna kecuali superadmin
- **Pengaturan**: Konfigurasi operasional (bukan sistem)
- **Master Data**: 
  - CRUD santri, pengajar, halaqah, jadwal
  - Tidak bisa akses superadmin settings
- **Laporan**: Laporan operasional
- **Audit**: Log aktivitas (batas waktu tertentu)

### 2.3 teacher
- **Dashboard**: Laporan halaqah yang diajar
- **Master Data**: 
  - Lihat santri di halaqahnya
  - Lihat jadwal halaqahnya
  - Tidak bisa mengakses data luar halaqah
- **Presensi**: Input presensi santri halaqahnya
- **Hafalan**: Input catatan hafalan, murajaah, tasmi santri halaqahnya
- **Ummi**: Input setoran mengaji santri halaqahnya
- **Laporan**: Laporan halaqahnya sendiri

### 2.4 guardian
- **Dashboard**: Progress hafalan anaknya
- **Master Data**: 
  - Lihat data anaknya sendiri
  - Lihat jadwal anaknya
  - Tidak bisa akses data santri lain
- **Presensi**: Lihat presensi anaknya
- **Hafalan**: Lihat progress hafalan anaknya
- **Ummi**: Lihat setoran mengaji anaknya
- **Laporan**: Laporan progress anaknya

## 3. Pembatasan Data Berdasarkan Role

### 3.1 Tabel dan Field yang Dibatasi
```
users:
- super_admin: lihat semua
- admin: lihat semua kecuali superadmin
- teacher: lihat dirinya sendiri + pengajar di halaqahnya
- guardian: lihat dirinya sendiri

teachers:
- super_admin: lihat semua
- admin: lihat semua
- teacher: lihat dirinya sendiri
- guardian: tidak bisa akses

students:
- super_admin: lihat semua
- admin: lihat semua
- teacher: lihat santri di halaqahnya
- guardian: lihat anaknya sendiri

guardians:
- super_admin: lihat semua
- admin: lihat semua
- teacher: tidak bisa akses
- guardian: lihat dirinya sendiri + anaknya
```

### 3.2 Filter Data Otomatis
- Setiap query database harus menyertakan filter berdasarkan role
- Gunakan views atau CTE untuk membatasi data yang terlihat
- Implementasi di lapisan data access layer

## 4. Pembatasan Aksi Berdasarkan Role

### 4.1 Create (Buat)
- **super_admin**: Bisa buat semua jenis data
- **admin**: Bisa buat kecuali user dengan role lebih tinggi
- **teacher**: Bisa buat presensi, hafalan, ummi untuk santri halaqahnya
- **guardian**: Tidak bisa buat data baru

### 4.2 Read (Baca)
- Semua role bisa baca data yang diizinkan ruang lingkupnya

### 4.3 Update (Ubah)
- **super_admin**: Bisa ubah semua data
- **admin**: Bisa ubah data operasional
- **teacher**: Bisa ubah data presensi, hafalan, ummi santri halaqahnya
- **guardian**: Bisa ubah data profil dirinya sendiri

### 4.4 Delete (Hapus)
- **super_admin**: Bisa hapus semua data
- **admin**: Bisa hapus data operasional
- **teacher**: Bisa hapus data presensi, hafalan, ummi santri halaqahnya
- **guardian**: Tidak bisa hapus data

## 5. Implementasi Keamanan

### 5.1 Middleware Authentication
- Verifikasi token JWT di setiap request
- Ekstrak informasi role dari token
- Tambahkan header user info untuk audit trail

### 5.2 Middleware Authorization
- Implementasi role-based access control (RBAC)
- Middleware untuk setiap endpoint
- Validasi permission sebelum proses bisnis

### 5.3 Database Layer
- Stored procedures untuk operasi sensitif
- Views untuk batasan data
- Triggers untuk validasi data

### 5.4 Frontend Security
- Conditional rendering berdasarkan role
- Disable button/action sesuai permission
- Validasi ulang di frontend meskipun sudah di backend

## 6. Testing dan Verifikasi

### 6.1 Test Cases
- **Positive Testing**: Verifikasi akses yang diizinkan
- **Negative Testing**: Verifikasi pembatasan akses
- **Edge Cases**: Boundary testing

### 6.2 Automated Testing
- Unit test untuk setiap middleware
- Integration test untuk endpoint
- E2E test untuk flow aplikasi

### 6.3 Manual Testing
- User acceptance testing
- Cross-browser testing
- Mobile responsiveness testing

## 7. Timeline Implementasi

### 7.1 Tahap 1: Setup (1 minggu)
- Buat middleware authentication
- Implementasi RBAC framework
- Setup database views dan procedures

### 7.2 Tahap 2: Backend (2 minggu)
- Implementasi permission di semua endpoint
- Validasi data layer
- API testing

### 7.3 Tahap 3: Frontend (2 minggu)
- Conditional rendering UI
- Permission-based navigation
- User experience testing

### 7.4 Tahap 4: Testing & Deployment (1 minggu)
- Comprehensive testing
- Documentation
- Production deployment

## 8. Risiko dan Mitigasi

### 8.1 Risiko
- Data leak antar role
- Bypass permission
- Error di implementasi

### 8.2 Mitigasi
- Code review mandatory
- Automated security scanning
- Regular penetration testing

## 9. Monitoring dan Maintenance

### 9.1 Monitoring
- Log semua akses sensitif
- Monitor failed authentication
- Track permission violations

### 9.2 Maintenance
- Regular security updates
- Permission review periodik
- User feedback collection

Rencana ini memberikan kerangka kerja komprehensif untuk implementasi role-based access control di aplikasi Rumah Tahfidz.